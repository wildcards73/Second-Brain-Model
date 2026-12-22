# Hermes inventory compatibility fix

Apply over the Hermes Research Reliability Update. Close Second Brain OS, extract this ZIP into its existing project directory (the directory with launch-windows.bat), replace matching files, then launch again.

The gateway returned HTTP 200 with the list envelope object/platform/data, rather than a bare array. The parser now accepts the api_server list envelope as well as the earlier array format. List entries are still validated, and strict tool scope admission still refuses unrelated enabled tools, unrecognized inventories, or missing required tools. No Hermes configuration, credentials, notes, or database files are changed.

After starting Second Brain OS, open Hermes Agent Center > Research task > Refresh inventory. Check the reported count and enabled tools. Do not edit Hermes config until the inventory is verified.

Validated: TypeScript lint and five local mocked gateway / real MCP regression tests, including the actual envelope format.
