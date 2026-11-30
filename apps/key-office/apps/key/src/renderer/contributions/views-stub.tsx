// A page stand-in for views-behaviour.test.tsx: shows which page mounted and its props.
export const stub = (name: string) => (props: Record<string, unknown>) => <p data-view={name}>{JSON.stringify(Object.fromEntries(Object.entries(props).filter(([k, v]) => k !== "invoke" && v !== undefined)))}</p>;
