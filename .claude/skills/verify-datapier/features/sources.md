# Several sources

Files open side by side, become one table, and can be kept in the workspace.

```bash
node .claude/skills/verify-datapier/drive.mjs sources
node .claude/skills/verify-datapier/drive.mjs sources --dark
```

It makes its own files and works out every total from them:

1. Three yearly files, chosen at once, become one trend with every row and the same total.
2. A lookup with a repeated key is refused, and the dashboard stays as it was. Keeping one row for each key in Build's Pipeline & Sources fixes it, and the rows and total don't change.
3. A cleaned and a raw source are saved to the workspace, and a draft lists its Gold with what it was made of. A Viewer is told of none of them, and storage refuses them each file.
4. After a reload the sources and the combined rows are back. They can be taken apart, and a dataset opens from the start page.

## Gotchas

- The stand-in cloud runs the real migrations, but Supabase's own storage service is not in it. Try the storage rules on a real project before a release.
- Postgres gives the keys of a JSON object back in an order of its own, so never compare a stored pipeline as text.
