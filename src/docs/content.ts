// What the docs page says that isn't in the code. Tools are not listed here: they come from the catalog.

/** Every Tool group, in the order the page shows them. A new group without an entry fails catalog.test.ts. */
export const GROUPS: Record<string, { title: string; about: string }> = {
  dashboard: { title: 'Dashboard', about: 'What is on screen now. The built-in model is told this with every prompt, so only MCP agents need to ask.' },
  data: { title: 'Data', about: 'Look things up without changing anything. Queries can only read the loaded file.' },
  answer: { title: 'Answers', about: 'Answer a question with a chart or number you can pin.' },
  chart: { title: 'Charts', about: 'Add charts and change what they show or how they look.' },
  filter: { title: 'Filters', about: 'Narrow the rows behind one chart or the whole dashboard.' },
  tile: { title: 'Tiles', about: 'Hide, move, reset and tidy what is on the dashboard.' },
  layout: { title: 'Layout', about: 'Arrange the dashboard and open panels.' },
  brief: { title: 'Brief', about: 'What the numbers mean: which column plays which role, and how measures are defined.' },
  sql: { title: 'SQL', about: 'Write and run queries in the SQL explorer.' },
  history: { title: 'History', about: 'Take changes back.' },
  questions: { title: 'Questions', about: 'How much DataPier asks before it acts.' },
};

export const FEATURES: { title: string; items: [name: string, what: string][] }[] = [
  {
    title: 'Load data', items: [
      ['Files', 'CSV, TSV, JSON, JSON Lines and Parquet, up to about 1 GB.'],
      ['Links', 'GitHub, Google Sheets and Drive, Dropbox, S3, Hugging Face and others, or any direct link to a file.'],
      ['In your browser', 'DuckDB reads the file inside the tab. Nothing is uploaded unless you share.'],
      ['A dashboard at once', 'Fixed rules pick a date, a measure and a category and draw the first charts. No model is needed.'],
    ],
  },
  {
    title: 'Charts', items: [
      ['Kinds', 'Bars, line, area, dots, histogram, table and number.'],
      ['Chart editor', 'The pencil on a chart opens it: a live picture, and tabs for prompts, data, style and spec.'],
      ['Highlights and notes', 'Mark the highest or lowest, add a line at a target, or a few words beside one category.'],
      ['Zoom', 'Double-click a month to see its days, or a histogram bar to split it.'],
      ['Filters that link', 'Select on one chart and the others follow.'],
      ['Spec', 'Read, try and export the Mosaic spec behind any chart, as YAML or JSON.'],
    ],
  },
  {
    title: 'Arrange', items: [
      ['Resize', 'Pull an edge or the corner. Only that chart gets taller; nothing beside it stretches.'],
      ['Move', 'Drag a chart by its header: beside, above or below another, or into an empty space.'],
      ['Undo', 'Every change can be taken back, whoever made it.'],
    ],
  },
  {
    title: 'Trust', items: [
      ['Brief', 'Every definition behind the numbers, marked open, assumed or confirmed. Only you can confirm one.'],
      ['Checks', 'Duplicates, missing dates and other problems are looked for, and shown when found.'],
      ['Approval', 'In Hybrid, a change to what a number means waits for you. Grill asks about every change; Auto about none.'],
      ['Logs', 'Every request to the model and to DuckDB, and the exact prompt behind each reply.'],
    ],
  },
  {
    title: 'Ask and share', items: [
      ['Prompts', 'Type what you want changed or a question. Common changes such as "top 10" work without a model.'],
      ['Your own model', 'Any OpenAI-compatible server, such as LM Studio or Ollama.'],
      ['AI agents', 'Let Claude and other MCP clients work on the dashboard you have open.'],
      ['Share links', 'Upload a copy and send a link. Anyone with it can see the data until you delete it.'],
    ],
  },
];
