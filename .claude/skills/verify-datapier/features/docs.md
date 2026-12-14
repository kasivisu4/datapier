# The docs site

## Sub-features

- A front page with four steps, and guide pages made from `@guide` comments, with a sidebar, search and a dark mode.
- AI tools: a page of cards for each group, made from the catalog.
- Pictures of the real app.

## How to get to it (user POV)

`Docs` on the start page, and in the menu at the top right. `Version` there opens the versions, and `How to connect one` the page about agents. `Open the app` leads back.

## Driving it with drive.mjs

```bash
node .claude/skills/verify-datapier/drive.mjs docs
node .claude/skills/verify-datapier/drive.mjs docs --pictures
```

It passes when every page in the sidebar shows at 1440 and 390 px without overflow, broken pictures or leftover markup; a Tool in the list opens its section; search finds a Tool; and the MCP server can be downloaded.

## Gotchas

- Links to pages that don't exist are found by `pnpm build`, not here: the development server answers for any address.
- The pictures are taken without a model, at twice the size. Retake them when the app's look changes.
- Every page is generated when the site starts. To change one, change the comment in the file named at its foot.
