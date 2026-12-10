# Build Sequence

Drop in a building model and the contractor's schedule, and watch the building go up.

- **Model:** IFC (export from Revit with *File › Export › IFC*).
- **Schedule:** PDF printed from MS Project / P6, Excel, or CSV.

Everything runs in the browser. Files never leave your machine.

## Use

| | |
|---|---|
| Play / pause | <kbd>Space</kbd> or ▶ |
| Step a day / week | <kbd>←</kbd> <kbd>→</kbd>, with <kbd>Shift</kbd> for a week |
| Scrub | drag the timeline |
| Scroll the Gantt | drag or wheel |
| Schedule (Gantt) | chevron at the right of the timeline, or <kbd>S</kbd> |
| Section | layers button or <kbd>C</kbd>, then drag the slider at the right edge |
| Upcoming work as ghost | eye button or <kbd>G</kbd> |
| Reset view | house button or <kbd>H</kbd> |
| Select | click an element or a task; <kbd>Esc</kbd> clears |
| Zoom to | double-click |

**Colour modes:** *Progress* shows work in progress in its trade colour and finished work in white. *Trades* tints finished work by trade. *Δ* compares against a second schedule (*⋯ › Compare with schedule…*) or against actual dates in the file: green is ahead, red is behind.

**Fixing links:** select a task, press **Edit**, then click elements to add or remove them (<kbd>Shift</kbd>-click takes every element of the same type on that level). Edits are saved in the browser per model and schedule, and can be exported or imported from the **⋯** menu.

## How tasks find their elements

The IFC needs no schedule IDs. Each task is read for:

1. **Where:** building and level, from the task and its parent groups ("Building A › Wood Framing › Frame – Level 3 Walls").
2. **What:** a trade dictionary maps wording to components ([`src/link/rules.ts`](src/link/rules.ts)). For example "frame … walls" means exterior and rated walls, "hang GWB" means partitions and ceilings, and "MEP finishes" means fixtures and lights.
3. **Area:** corridor walls go to corridor tasks and unit work goes to unit tasks.

Elements are classified from their IFC class, Revit family/type name, materials and *IsExternal* flag ([`src/link/classify.ts`](src/link/classify.ts)). Building and level come from the storey name, corrected by footprint, because Revit levels are often shared between buildings.

Details:

- **Tall walls:** multi-storey walls grow level by level, following each floor's framing task.
- **Sweep:** inside a task, elements appear in a sweep across the building rather than all at once.
- **Collapsed groups:** where a PDF print hides a group's subtasks (e.g. "Units – 18 Total" on levels 2–5), they are re-created from an expanded twin and scaled to that group's dates. They show in grey in the Gantt.
- **Non-physical tasks:** staffing, permits, inspections and procurement never link to anything.

To tune the dictionary for another contractor's wording, edit `RULES`. Each rule is a regular expression, the component kinds it places, and the trade colour.

## Develop

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # parsers + linking engine
npm run build      # static site in dist/, deploy anywhere
```

Stack: TypeScript, Vite, three.js, web-ifc (in a worker), pdf.js, SheetJS. All geometry is merged into a few draw calls, and per-element state (colour, visibility, growth) lives in a texture that is updated each frame.
