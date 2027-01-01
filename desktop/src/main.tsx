import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

/** If a screen breaks, say so and offer a way back instead of showing an empty window. */
class Guard extends Component<{ children: ReactNode }, { e: Error | null }> {
  state = { e: null as Error | null }; static getDerivedStateFromError(e: Error) { return { e }; }
  render() { return this.state.e ? <div className="grid h-full place-items-center p-10 text-center"><div><h1 className="text-xl font-bold">Something broke on this screen</h1><p className="selectable mt-2 text-dim">{this.state.e.message}</p><button className="mt-5 h-10 rounded-lg bg-accent px-5 font-semibold text-on-accent" onClick={() => location.reload()}>Reload Voxora</button></div></div> : this.props.children; }
}
createRoot(document.getElementById('root')!).render(<Guard><App /></Guard>);
