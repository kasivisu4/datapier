# DataPier

An open-source data analytics framework built on Mosaic, with a ready-to-use app, where a person works with an agent to explore their own data and build interactive dashboards from it.

## Language

**Brief**:
The record of what the user means a dashboard to show, and the only editable source of truth for it. Everything built is derived from the Brief, and changes to what is built do not flow back into it.
_Avoid_: Spec, requirements, config

**Mosaic spec**:
The declarative description of a dashboard that is generated from the Brief. It can be exported and edited, but is then no longer covered by the Brief.
_Avoid_: Spec (unqualified)

**SQL tile**:
A dashboard tile pinned from hand-written SQL. It is visibly marked as outside the Brief, so the Brief's definitions do not apply to it.
_Avoid_: Custom tile, query tile

**Field status**:
How settled one field of the Brief is: **open** (no value yet), **assumed** (has a value the user has not confirmed, including one inferred from the data), or **confirmed** (the user has acted to accept it).
_Avoid_: Confidence, state

**Definition**:
A named meaning for a metric or field, such as what counts as a default, saved with the dataset rather than with one Brief.
_Avoid_: Metric, formula, rule

**Question mode**:
How much the agent asks before building: **Hybrid** (the default; a few questions about fields that affect numbers), **Auto** (no questions) or **Grill** (works through more of the open and assumed fields).
_Avoid_: Interview mode, strictness

**Check**:
A Tool that tests a result against the data or the Brief. A result whose checks have not finished is **unchecked**, never shown as passing.
_Avoid_: Validation, test

**Temporary answer**:
The response to a follow-up question, which leaves the Brief and the dashboard unchanged unless the user pins it. An explicit edit request is not a follow-up question; it changes the Brief.
_Avoid_: Preview, draft

**Panel**:
One self-contained part of the app for working with the data, such as the dashboard, the Brief or a SQL editor.
_Avoid_: View, widget

**Layout**:
A saved arrangement of Panels that the user can change.
_Avoid_: View, workspace

**Tool**:
A repeatable operation that uses no model, such as profiling the data or running a check.
_Avoid_: Function, action

**Skill**:
A capability that uses a model, plus any Tools, to do one job, such as drafting the Brief.
_Avoid_: Agent

**Chart catalog**:
The fixed set of chart types a dashboard can use. The model picks from it; DataPier does not write new chart code while you work.
_Avoid_: Chart library, templates

**Extension**:
Anything that adds to DataPier from outside the core: a Domain pack, catalog chart, Tool, Skill or Panel.
_Avoid_: Plugin, add-on

**Domain pack**:
An optional bundle of metric templates, Layouts and charts for one field, such as lending. The core works without any.
_Avoid_: Template pack, vertical, plugin

**Persona**:
A starting Layout with suggested defaults for a kind of user. It never restricts what the user can do or changes how a number is calculated.
_Avoid_: Role, permission, user type
