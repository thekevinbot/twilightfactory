// The mod's JSX, as `h` makes it, before to-ink.ts draws it.
export type Child = Element | string | number;

export interface Element {
  type: string;
  props: Record<string, unknown>;
  children: Child[];
}

// A Button or an Input: what the ring can be on.
export interface Control extends Element {
  props: {
    key: string;
    autoFocus?: boolean;
    hotkey?: string;
    plain?: boolean;
    dimColor?: boolean;
    label?: string;
    value?: string;
    placeholder?: string;
    submitLabel?: string;
    onPress?: (press: { element: string }) => unknown;
    onInput?: (value: string) => unknown;
    onSubmit?: (value: string) => unknown;
  };
}

type Loose = Child | Loose[] | boolean | null | undefined;

const flat = (each: Loose): Child[] => {
  if (Array.isArray(each)) {
    return each.flatMap(flat);
  }
  return each === null || each === undefined || typeof each === 'boolean' ? [] : [each];
};

export const h = (type: string, props: Record<string, unknown> | null, ...children: Loose[]): Element => ({
  type,
  props: props ?? {},
  children: flat(children),
});

export const Fragment = 'Fragment';

const isControl = (element: Element): element is Control => element.type === 'Button' || element.type === 'Input';

// In drawing order, which is the order Tab walks them in.
export const controls = (tree: Child | undefined): Control[] => {
  if (tree === undefined || typeof tree !== 'object') {
    return [];
  }
  return [...(isControl(tree) ? [tree] : []), ...tree.children.flatMap(controls)];
};
