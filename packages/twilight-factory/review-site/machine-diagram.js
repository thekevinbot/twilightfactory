// mermaid is large, so it loads with the first diagram rather than with the page.
let loaded;
const mermaid = () => {
  loaded ??= import('mermaid').then(({ default: library }) => {
    library.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'strict' });
    return library;
  });
  return loaded;
};

// No bold: mermaid sizes a box for its plain label, and a wider one is cut off.
const LIT = 'classDef current fill:#ffb547,stroke:#ffb547,color:#000';
const NODE = /(?<id>[A-Za-z][\w-]*)(?<open>\[\[|\[|\{|\()(?<label>[^\]})]*)(?:\]\]|\]|\}|\))/g;

// A README names each state by its node's label, except an agent the machine enters, drawn as a subroutine (`[[agent.md: …]]`).
const stateNode = (source, state) => {
  const nodes = [...source.matchAll(NODE)].map(({ groups }) => groups);
  return (nodes.find(({ label }) => label.trim() === state) ?? (state === 'AGENT' ? nodes.find(({ open }) => open === '[[') : undefined))?.id;
};

// mermaid names a node's group in its drawing after the node, with a prefix and a count.
const nodeId = group => /-flowchart-(?<id>.+)-\d+$/.exec(group.id)?.groups.id;

const light = (svg, id) => {
  const page = document.createElement('template');
  page.innerHTML = svg;
  for (const group of page.content.querySelectorAll('g.node')) {
    group.classList.toggle('current', nodeId(group) === id);
  }
  return page.innerHTML;
};

// mermaid measures its drawing in the page, by default at the end of the body, where it takes width from the chat and the tab.
let sheet;
const drawingSheet = () => {
  if (!sheet) {
    sheet = Object.assign(document.createElement('div'), { className: 'drawing-sheet' });
    document.body.append(sheet);
  }
  return sheet;
};

const drawn = new Map();
const lit = new Map();

const draw = (source, ready) => {
  drawn.set(source, '');
  const id = `tf-machine-${drawn.size}`;
  mermaid()
    .then(library => library.render(id, `${source}\n    ${LIT}`, drawingSheet()))
    .then(
      ({ svg }) => {
        drawn.set(source, svg);
        ready();
      },
      () => undefined,
    );
};

const litSvg = (source, state) => {
  const svg = drawn.get(source);
  const id = state ? stateNode(source, state) : undefined;
  if (!(svg && id)) {
    return svg;
  }
  const key = `${id} ${source}`;
  if (!lit.has(key)) {
    lit.set(key, light(svg, id));
  }
  return lit.get(key);
};

// The machine's README flowchart with its current state lit (#2705). mermaid draws it once, off the paint, and `ready`
// repaints when it has; until then and after a failed draw it is an empty box. A move only lights another box, so the
// chart stays up through it (#3396).
export const diagramHtml = (source, state, ready) => {
  if (!drawn.has(source)) {
    draw(source, ready);
  }
  return `<div class="diagram">${litSvg(source, state)}</div>`;
};
