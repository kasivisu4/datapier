// What the tool reference says that isn't in the code. Tools are not listed here: they come from the catalog.

/** Every Tool group, in the order the docs show them. A new group without an entry fails catalog.test.ts. */
export const GROUPS: Record<string, { title: string; about: string }> = {
  dashboard: { title: 'Dashboard', about: 'What is on screen now. The built-in model is told this with every prompt, so only MCP agents need to ask.' },
  data: { title: 'Data', about: 'Open a file, and look things up in it. Queries can only read.' },
  source: { title: 'Sources', about: 'Several sources open at once: cleaning each, and combining them into one table. Nobody but you can use these.' },
  dataset: { title: 'Datasets', about: 'The datasets a workspace keeps. Nobody but you can use these.' },
  answer: { title: 'Answers', about: 'Answer a question with a chart or number you can pin.' },
  model: { title: 'Models', about: 'Predict something for each row. An AI can prepare a model; only you can start training it.' },
  chart: { title: 'Charts', about: 'Add charts and change what they show or how they look.' },
  block: { title: 'Headings, text and notes', about: 'Put words between the charts, so a dashboard reads like a short report.' },
  export: { title: 'Downloads', about: 'A chart as a picture, and tables and rows as CSV.' },
  filter: { title: 'Filters', about: 'Narrow the rows behind one chart or the whole dashboard.' },
  tile: { title: 'Tiles', about: 'Hide, move, reset and tidy what is on the dashboard.' },
  layout: { title: 'Layout', about: 'Arrange the dashboard, name it, and choose what is on screen.' },
  people: { title: 'People', about: 'Who is in the workspace, and what they may do. Nobody but you can use these.' },
  product: { title: 'Data Products', about: 'Drafts, versions, and the servers a workspace lists. Nobody but you can use these.' },
  flag: { title: 'Flags', about: 'What is worth a look in a draft before it is published, and what readers ask. An AI can only suggest a flag.' },
  discussion: { title: 'Discussion', about: 'Threads on Data Products and their charts, and your notifications. Nobody but you can use these.' },
  theme: { title: 'Colors', about: 'The colors of every chart at once, for the person looking.' },
  brief: { title: 'Brief', about: 'What the numbers mean: which column plays which role, and how measures are defined.' },
  sql: { title: 'SQL', about: 'Write and run queries in the SQL explorer.' },
  history: { title: 'History', about: 'Take changes back.' },
  questions: { title: 'Questions', about: 'How much DataPier asks before it acts.' },
};
