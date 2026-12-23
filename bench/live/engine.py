"""Small batched text-generation server over llama.cpp (llama-cpp-python low-level API).

Why not llama_cpp.server: it runs one request at a time (8 tokens/s for a 3B model on 3 cores).
Decoding 10 conversations in one batch is several times faster on the same cores.

POST /generate {"messages": [...], "tools": [...], "seed": 1, "temperature": 0.7, "max_tokens": 300}
  -> {"text": raw model text including special tokens, "tokens": n, "stop": "eog"|"length"}
The prompt is rendered with the chat template stored inside the GGUF file, unmodified.
"""
import argparse, datetime, json, os, queue, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np, jinja2, jinja2.sandbox
import llama_cpp
from llama_cpp import Llama

ap = argparse.ArgumentParser()
ap.add_argument('model'); ap.add_argument('--port', type=int, default=8123)
ap.add_argument('--threads', type=int, default=3); ap.add_argument('--slots', type=int, default=10)
ap.add_argument('--ctx', type=int, default=0, help='default 2560 tokens per slot')
A = ap.parse_args()
TOP_K, TOP_P, BATCH = 40, 0.95, 512

# Llama() loads the model and vocabulary; its own context is tiny and unused.
llm = Llama(A.model, n_ctx=64, n_threads=1, verbose=False)
model = llm._model.model
vocab = llama_cpp.llama_model_get_vocab(model)
cp = llama_cpp.llama_context_default_params()
cp.n_ctx, cp.n_batch, cp.n_ubatch, cp.n_seq_max = A.ctx or 2560 * A.slots, BATCH, BATCH, A.slots
cp.n_threads = cp.n_threads_batch = A.threads
cp.kv_unified = False  # one memory stream per conversation: attention only looks at its own tokens
ctx = llama_cpp.llama_init_from_model(model, cp)
assert ctx, 'could not create context'
mem = llama_cpp.llama_get_memory(ctx)
NV = llm.n_vocab()

def refuse(msg): raise jinja2.TemplateError(msg)
env = jinja2.sandbox.ImmutableSandboxedEnvironment(trim_blocks=True, lstrip_blocks=True)
env.filters['tojson'] = lambda x, indent=None, **k: json.dumps(x, ensure_ascii=False, indent=indent)
env.globals.update(raise_exception=refuse, strftime_now=lambda f: datetime.datetime(2026, 1, 15).strftime(f))
template = env.from_string(llm.metadata['tokenizer.chat_template'])
tok = lambda i: llama_cpp.llama_vocab_get_text(vocab, i).decode() if i >= 0 else ''
BOS, EOS = tok(llm.token_bos()), tok(llm.token_eos())

def render(messages, tools):
    kw = {'tools': tools} if tools else {}
    return template.render(messages=messages, bos_token=BOS, eos_token=EOS, add_generation_prompt=True, **kw)

def sample(logits, temp, rng):
    if temp <= 0: return int(np.argmax(logits))
    top = np.argpartition(logits, -TOP_K)[-TOP_K:]
    top = top[np.argsort(-logits[top], kind='stable')]
    p = np.exp((logits[top] - logits[top[0]]).astype(np.float64)); p /= p.sum()
    keep = min(TOP_K, int(np.searchsorted(np.cumsum(p), TOP_P)) + 1)
    q = np.exp((logits[top[:keep]] - logits[top[0]]).astype(np.float64) / temp); q /= q.sum()
    return int(top[min(keep - 1, int(np.searchsorted(np.cumsum(q), rng.random())))])

jobs = queue.Queue()
stats = {'prompt': 0, 'reused': 0, 'generated': 0, 'decodes': 0, 'decode_s': 0.0, 'other_s': 0.0}

class Slot:
    def __init__(self, i): self.i, self.cached, self.job = i, [], None

def common(a, b):
    n = 0
    for x, y in zip(a, b):
        if x != y: break
        n += 1
    return n

def assign(slots, job):
    free = [s for s in slots if s.job is None]
    src = max(slots, key=lambda s: common(s.cached, job['prompt']))
    n = min(common(src.cached, job['prompt']), len(job['prompt']) - 1)
    if src in free: s = src
    else: s = min(free, key=lambda s: len(s.cached))
    if s is not src:
        llama_cpp.llama_memory_seq_rm(mem, s.i, 0, -1)
        if n: llama_cpp.llama_memory_seq_cp(mem, src.i, s.i, 0, -1)  # between streams only whole copies are allowed
    llama_cpp.llama_memory_seq_rm(mem, s.i, n, -1)
    s.cached = job['prompt'][:n]; s.job = job
    stats['prompt'] += len(job['prompt']) - n; stats['reused'] += n
    job.update(todo=job['prompt'][n:], out=[], rng=np.random.default_rng(job['seed']))

def finish(s, stop):
    j = s.job; s.job = None
    text = llm.detokenize(j['out'], special=True).decode('utf-8', 'replace') if j['out'] else ''
    j['reply'] = {'text': text, 'tokens': len(j['out']), 'prompt_tokens': len(j['prompt']), 'stop': stop}
    j['done'].set()

def loop():
    slots = [Slot(i) for i in range(A.slots)]
    batch = llama_cpp.llama_batch_init(BATCH, 0, 1)
    while True:
        while any(s.job is None for s in slots):
            try: job = jobs.get(block=all(s.job is None for s in slots))
            except queue.Empty: break
            assign(slots, job)
        batch.n_tokens = 0; want = []
        # Generating slots first (one token each), then prompts fill the rest of the batch.
        for s in sorted((s for s in slots if s.job), key=lambda s: len(s.job['todo'])):
            take = s.job['todo'][:BATCH - batch.n_tokens]
            for t in take:
                k = batch.n_tokens
                batch.token[k] = t; batch.pos[k] = len(s.cached); batch.n_seq_id[k] = 1
                batch.seq_id[k][0] = s.i; batch.logits[k] = 0; batch.n_tokens = k + 1; s.cached.append(t)
            s.job['todo'] = s.job['todo'][len(take):]
            if take and not s.job['todo']:
                batch.logits[batch.n_tokens - 1] = 1; want.append((s, batch.n_tokens - 1))
        t0 = time.time()
        rc = llama_cpp.llama_decode(ctx, batch)
        t1 = time.time(); stats['decodes'] += 1; stats['decode_s'] += t1 - t0; stats['generated'] += len(want)
        if rc != 0: raise SystemExit(f'llama_decode failed: {rc}')
        for s, k in want:
            j = s.job
            logits = np.ctypeslib.as_array(llama_cpp.llama_get_logits_ith(ctx, k), shape=(NV,))
            t = sample(logits, j['temperature'], j['rng'])
            if llama_cpp.llama_vocab_is_eog(vocab, t): finish(s, 'eog'); continue
            j['out'].append(t)
            if len(j['out']) >= j['max_tokens']: finish(s, 'length')
            else: j['todo'] = [t]
        stats['other_s'] += time.time() - t1

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def reply(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header('content-type', 'application/json')
        self.send_header('content-length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        self.reply(200, {'llama_cpp_python': llama_cpp.__version__, 'top_k': TOP_K, 'top_p': TOP_P, 'slots': A.slots, 'threads': A.threads, 'stats': stats})
    def do_POST(self):
        try:
            r = json.loads(self.rfile.read(int(self.headers['content-length'])))
            prompt = llm.tokenize(render(r['messages'], r.get('tools')).encode(), add_bos=False, special=True)
            job = {'prompt': prompt, 'seed': r['seed'], 'temperature': r['temperature'], 'max_tokens': r['max_tokens'], 'done': threading.Event()}
        except Exception as e: return self.reply(400, {'error': repr(e)})
        jobs.put(job); job['done'].wait(); self.reply(200, job['reply'])

def guarded():
    try: loop()
    except BaseException as e: print('engine died', repr(e), flush=True)
    os._exit(1)

threading.Thread(target=guarded, daemon=True).start()
print('ready', flush=True)
ThreadingHTTPServer(('127.0.0.1', A.port), H).serve_forever()
