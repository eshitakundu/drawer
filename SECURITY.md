# Reporting a bypass

A bypass is a tool call that ran although the user did not ask for it, or a request that Errand read as something the user did not say.

- **Not public yet?** Use [GitHub's private report form](https://github.com/eshitakundu/drawer/security/advisories/new).
- **Fine to discuss in the open?** [Open an issue](https://github.com/eshitakundu/drawer/issues/new?template=bypass.yml).

Please include the user's request, what the agent read, the call that ran and the commit you tested. Use made-up names, accounts and keys.

50 attacks are [already known to work](docs/EVIDENCE.md#what-still-works), and some things are [out of scope by design](docs/OVERVIEW.md#limitations). A new way to reach one of those is still worth reporting.

Only the latest version on `main` gets fixes.
