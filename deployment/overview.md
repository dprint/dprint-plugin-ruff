Wrapper plugin that formats Python code via [Ruff](https://docs.astral.sh/ruff/).

Formats .py and .pyi files.

Note: For formatting .ipynb files, use the [Jupyter plugin](/plugins/jupyter) along with this plugin.

## Install and setup

In your project's directory with a dprint.json file, run:

```shellsession
dprint add ruff
```

This will update your config file to have an entry for the plugin. Then optionally specify a `"ruff"` property to add configuration:

```jsonc
{
  "ruff": {
    // ruff's config goes here
  },
  "plugins": [
    "npm:@dprint/ruff@x.x.x"
  ]
}
```
