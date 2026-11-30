# Declarative Plugin Authoring Guide

Second Brain OS supports **declarative JSON extensions** so community packs can contribute filing rules, tags, and prompt templates without executing untrusted JavaScript or native code on your PC.

## Security Model

- Manifests are validated by `validatePluginManifest()` in `server/plugins.ts`.
- Executable fields such as `script`, `main`, `entrypoint`, `code`, `eval`, or `command` are strictly rejected.
- Users inspect requested permissions and app version compatibility (`minAppVersion`) before installing.
- Installed plugins are version-pinned by default, toggleable at runtime, and removable without deleting any user notes or saved sources.

## Manifest Schema (`manifest.json`)

```json
{
  "id": "gamemind-rules-plugin",
  "name": "GameMind & Creative Stack Filing Pack",
  "version": "1.0.0",
  "minAppVersion": "1.0.0",
  "author": "Second Brain Local",
  "description": "Adds deterministic filing rules for GameMind, Blender, Gameplay, and Python.",
  "permissions": ["filing-rules"],
  "filingRules": [
    {
      "pattern": "GameMind",
      "targetFolder": "Projects/GameMind",
      "domainId": "projects",
      "matchType": "keyword"
    }
  ],
  "promptTemplates": [
    {
      "title": "Design Decision Audit",
      "prompt": "Compare dated decisions in my notes and cite timestamps/files."
    }
  ]
}
```

Look at `plugins/gamemind-rules-plugin/manifest.json` for the working bundled example.
