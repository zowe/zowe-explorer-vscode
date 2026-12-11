# Contribution Guidelines

This document is intended to be a living summary of conventions & best practices for development of the Visual Studio Code Extension for Zowe.

## Primary Contribution Guidelines

The following information is critical to working with the code, running/writing/maintaining automated tests, developing consistent syntax in your plug-in, and ensuring that your plug-in integrates with Zowe CLI properly:

| For more information about ...                                                 | See:                                                                                                               |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| General guidelines that apply to contributing to Zowe CLI and Plug-ins         | [Contribution Guidelines](https://github.com/zowe/zowe-cli/blob/master/CONTRIBUTING.md)                            |
| Conventions and best practices for creating packages and plug-ins for Zowe CLI | [Package and Plug-in Guidelines](https://github.com/zowe/zowe-cli/blob/master/docs/PackagesAndPluginGuidelines.md) |
| Guidelines for running tests on Zowe CLI                                       | [Testing Guidelines](https://github.com/zowe/zowe-cli/blob/master/docs/TESTING.md)                                 |
| Guidelines for running tests on the plug-ins that you build for Zowe CLI       | [Plug-in Testing Guidelines](https://github.com/zowe/zowe-cli/blob/master/docs/PluginTESTINGGuidelines.md)         |
| Documentation that describes the features of the Imperative CLI Framework      | [About Imperative CLI Framework](https://github.com/zowe/imperative/wiki)                                          |
| Versioning conventions for Zowe CLI and Plug-ins                               | [Versioning Guidelines](https://github.com/zowe/zowe-cli/blob/master/docs/MaintainerVersioning.md)                 |

## Contribution Guidelines Specific to the VSC Extension for Zowe

The following guidelines apply specifically to the extension:

### Pull request feedback: three-strike rule

Contributors are expected to respond to review feedback on their pull requests. If a contributor does not respond, maintainers will send three reminders, one per week. If the contributor still has not responded within one week after the third reminder, the pull request will be closed.

### Testing builds in a sandbox

`pnpm sandbox` opens a separate VS Code with only the given Zowe Explorer builds installed. Its settings and extensions live under `.vscode-test/sandbox`, and `ZOWE_CLI_HOME` points to `.vscode-test/sandbox/zowe-home` for global Zowe config.

**Only run builds you trust.** This separates VS Code profiles, not permissions. Extensions still run as your user with access to local files, the OS credential vault, and inherited environment variables, including other `ZOWE_*` variables. Review fork PRs before testing their builds; use a disposable VM without real credentials if you need to test untrusted code.

Secure credential storage stays enabled by default. If you previously used a sandbox that turned it off, re-enable `zowe.security.secureCredentialsEnabled` in that sandbox's settings. Only turn it off with disposable test credentials: credentials saved to the Zowe config can then be stored in plaintext.

```sh
pnpm package && pnpm sandbox            # your local build (the VSIXes in dist/)
pnpm sandbox --pr 1234                  # the CI build of a pull request
pnpm sandbox --ref main                 # the CI build of a branch, tag or commit
pnpm sandbox --pr 1234 --vscode 1.101.0 # a specific VS Code version
```

`--pr` and `--ref` need the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`. Run `pnpm sandbox --help` for all options.

### AI assistance for good first issues

Issues labeled `good first issue` are intended to help new contributors learn the codebase and gain development experience. AI should not be used to completely implement these issues. AI may be used for guidance, explanations, or feedback, but contributors should develop the implementation themselves.
