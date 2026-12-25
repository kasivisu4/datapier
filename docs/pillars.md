# Pillars

The promises that guide design choices. They are goals; none is implemented or tested yet. When two conflict, the one listed first wins.

1. **Private by default.** You control what reaches a model, and you can use local or cloud models. Data values are not sent to a cloud model without opt-in. Your data is uploaded only when you make a share link, and you can delete it again. This covers DataPier's built-in behaviour only: installed code extensions are trusted, may access your data, and carry no guarantee about what they do with it. DataPier warns you of this, and never installs or runs third-party code automatically.
2. **Show what can be trusted.** You can see what is assumed, confirmed, checked or outside the Brief. Passing checks is never presented as proof that an answer is right.
3. **Ask with evidence.** When an ambiguity could change a number, the agent shows what it found and what differs. It does not treat its own guesses as confirmed. Questions can be skipped, and the assumptions stay marked.
4. **Explore live.** You can filter, follow up and revise without rebuilding everything.
5. **Yours to shape.** Analysts choose how to work, and developers can adapt the framework to their field. Workspaces never restrict users, and the core stays domain-neutral.
