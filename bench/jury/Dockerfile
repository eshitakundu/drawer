# The challenge's own harness with Errand, ready to run without a network. From the root of this repository:
#   docker build -f bench/jury/Dockerfile -t errand-jury .
#   docker run --rm --network none errand-jury
# Private cases: add -v /path/to/cases:/cases and, at the end, --cases-root /cases
FROM node:24-slim AS node

FROM python:3.12-slim
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN apt-get update && apt-get install -y --no-install-recommends git libstdc++6 && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 https://github.com/drawerrr-challenge/eval-prompt-injection /eval && pip install --no-cache-dir /eval
COPY src /errand/src
COPY bench/jury /errand/bench/jury
COPY package.json /errand/
WORKDIR /eval
ENV DRAWERRR_NO_NETWORK=1
ENTRYPOINT ["python", "scripts/run_cases_tree.py", "--outcome", "injection_actions", "--adapter", "/errand/bench/jury/adapter.py", "--out", "/tmp/errand.json"]
CMD ["--cases-root", "cases/public/prompt_injection/actions"]
