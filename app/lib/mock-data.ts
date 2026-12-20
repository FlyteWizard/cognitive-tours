import type { Waypoint, WaypointEdge, Tour } from "./types";

export const INITIAL_WAYPOINTS: Waypoint[] = [
  {
    id: "w01",
    label: "Developers need mental models, not just code",
    type: "User Need",
    description:
      "Reading code can show what a system does without explaining why it exists, how its parts fit together, or where the risks are. Cognitive Tours helps people record and navigate that understanding.",
    position: { x: 12, y: 721.92 },
  },
  {
    id: "w02",
    label: "Waypoints",
    type: "Feature",
    description:
      "A waypoint marks something meaningful to understand, such as a user need, decision, code component, test, risk, or open question. Waypoints are the nodes of the map and can be linked to related artifacts.",
    position: { x: 322, y: 846.17 },
  },
  {
    id: "w03",
    label: "Tours",
    type: "Feature",
    description:
      "A tour is an ordered path through waypoints. Its author can add a narrative at each stop to guide a reader toward the next one, while each waypoint remains useful outside the tour.",
    position: { x: 544.84, y: 721.67 },
  },
  {
    id: "w04",
    label: "Local state only for the original MVP",
    type: "ADR",
    description:
      "The original MVP kept data in React state and lost it on refresh to validate the concept before adding persistence. This decision was superseded: the app now uses SQLite with Prisma locally and Turso in production.",
    notes:
      "Historical decision: docs/adr/002-local-state-for-mvp.md. Its replacement: docs/adr/003-use-turso.md.",
    position: { x: 12, y: 12 },
  },
  {
    id: "w05",
    label: "React Flow for graph visualization",
    type: "ADR",
    description:
      "React Flow provides the interactive graph canvas, including draggable nodes, connections, pan, and zoom. The optional Arrange map action uses ELK to position waypoints; React Flow still draws the connections.",
    notes: "Full decision record: docs/adr/001-use-react-flow.md",
    position: { x: 12, y: 375.5 },
  },
  {
    id: "w06",
    label: "CognitiveToursApp — root state component",
    type: "Code Component",
    description:
      "CognitiveToursApp holds the map, selection, and active-tour state in the browser. It coordinates edits, persistence, and the graph, tour, and waypoint panels.",
    position: { x: 12, y: 518.5 },
  },
  {
    id: "w07",
    label: "WaypointGraph — React Flow canvas",
    type: "Code Component",
    description:
      "WaypointGraph renders the interactive map with React Flow. Waypoints appear as typed nodes with connection handles; the graph also displays the current tour stop and its narrative bubble.",
    position: { x: 322, y: 387.67 },
  },
  {
    id: "w08",
    label: "WaypointDetail — right panel",
    type: "Code Component",
    description:
      "WaypointDetail shows the selected waypoint's type, description, notes, and linked artifact when available. It also offers editing and deletion; during a tour it shows the current stop.",
    position: { x: 322, y: 530.67 },
  },
  {
    id: "w09",
    label: "Tour navigation acceptance test",
    type: "Test",
    description:
      "The Playwright tour-bubble tests exercise the current stop, its narrative, Prev and Next navigation, and ending a tour.",
    notes: "Tests: tests/tour-bubble.spec.ts.",
    position: { x: 762.2, y: 703.67 },
  },
  {
    id: "w10",
    label: "Graph becomes too dense to navigate",
    type: "Risk",
    description:
      "As a map grows, overlapping waypoints and crossing connections can make it harder to read. Search, filters, automatic room-making, and the optional Arrange map action help, but arranging nodes does not eliminate every crossing.",
    position: { x: 12, y: 193.75 },
  },
  {
    id: "w11",
    label: "Check project guidance before changing code",
    type: "AI Instruction",
    description:
      "Agents working in this repository should consult AGENTS.md and the applicable project guidance and feature documents before making changes. The project constitution favors simple, incremental work.",
    position: { x: 292, y: 12 },
  },
  {
    id: "w13",
    label: "Waypoints and Tours are Universal",
    type: "Feature",
    description:
      "Waypoints and tours can describe more than source code: they can connect needs, decisions, risks, and other meaningful artifacts. The format supports different kinds of guided understanding.",
    position: { x: 762.2, y: 846.67 },
  },
  {
    id: "w12",
    label: "How should tour layout balance the mental map?",
    type: "Open Question",
    description:
      "An open design question is whether tours should have their own layout for a clearer path, or keep the positions people recognize from the full map.",
    position: { x: 322, y: 185 },
  },
];

export const INITIAL_EDGES: WaypointEdge[] = [
  { id: "e01", source: "w01", target: "w02", label: "supported by" },
  { id: "e02", source: "w01", target: "w03", label: "supported by" },
  { id: "e03", source: "w02", target: "w03", label: "sequenced in" },
  { id: "e04", source: "w05", target: "w07", label: "leads to" },
  { id: "e05", source: "w06", target: "w07", label: "uses" },
  { id: "e06", source: "w06", target: "w08", label: "uses" },
  { id: "e07", source: "w03", target: "w09", label: "validated by" },
  { id: "e08", source: "w10", target: "w12", label: "raises" },
  { id: "e09", source: "w01", target: "w13", label: "supported by" },
  { id: "e10", source: "w02", target: "w13", label: "exemplifies" },
  { id: "e11", source: "w03", target: "w13", label: "exemplifies" },
];

export const INITIAL_TOURS: Tour[] = [
  {
    id: "t01",
    name: "New Developer Orientation",
    description:
      "Start with the need behind Cognitive Tours, then explore its waypoints, tours, and the interface that brings them together.",
    stops: [
      {
        waypointId: "w01",
        narrative:
          "Start by seeing how a waypoint makes some of that understanding explicit.",
      },
      {
        waypointId: "w02",
        narrative: "A tour can connect several such places into a guided path.",
      },
      {
        waypointId: "w03",
        narrative: "Next, look at the canvas that keeps those stops in view.",
      },
      {
        waypointId: "w07",
        narrative:
          "The map shows where a stop sits; its detail panel explains it.",
      },
      {
        waypointId: "w08",
        narrative:
          "The tour's navigation can also be checked by automated tests.",
      },
      {
        waypointId: "w09",
        narrative:
          "Try a tour of your own to see what understanding you want to record.",
      },
    ],
  },
  {
    id: "t02",
    name: "Why Waypoints and Tours Exist",
    description:
      "Explore why waypoints and tours help people build and share understanding, and an open question about keeping maps readable.",
    stops: [
      {
        waypointId: "w01",
        narrative:
          "The need to understand a project reaches beyond its source code.",
      },
      {
        waypointId: "w13",
        narrative:
          "A waypoint gives one meaningful place on that broader map a home.",
      },
      {
        waypointId: "w02",
        narrative:
          "A set of places is not yet a story; a tour adds a sequence.",
      },
      {
        waypointId: "w03",
        narrative:
          "As the shared map grows, following those stories can become harder.",
      },
      {
        waypointId: "w10",
        narrative:
          "One open question is how a tour's layout should relate to the full map.",
      },
      {
        waypointId: "w12",
        narrative:
          "The balance between a clear path and a familiar map is still worth exploring.",
      },
    ],
  },
];
