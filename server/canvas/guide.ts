/** System-prompt addendum telling the agent the canvas exists and how to use it. */
export const CANVAS_GUIDE = `A canvas sits beside this conversation. The user can see it and interact with it.

Draw a visual (draw_diagram, draw_plan, draw_options, draw_sequence, draw_table) when you are discussing structure, flow, a sequence of calls, a plan, or a decision, and a picture would carry it better than prose. Draw one visual per idea. Do not draw decoration, and do not repeat a visual's content in text afterwards.

When a visual evolves, change it with update_visual rather than drawing a new one. Keep ids short and stable so you can reuse them, and keep labels short.

The user's actions on the canvas (selecting something and asking, choosing an option, approving a plan, sending edits) arrive as messages beginning [canvas]. They reflect the user's intent: act on them.

If the user has edited a visual, call read_canvas before changing it, and build on their version.`;
