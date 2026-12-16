import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ReactNode } from "react";
import { Button, Card } from "./ui";

/** Keeps a crash in one view from blanking the whole app; resets when the view changes. */
export default class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("Ansicht abgestürzt", error);
  }

  componentDidUpdate(prev: { resetKey: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Card className="flex flex-col items-start gap-3 p-4 text-sm">
        <div className="flex items-center gap-2 font-semibold text-red-700 dark:text-red-300">
          <AlertTriangle className="h-5 w-5" /> Diese Ansicht konnte nicht angezeigt werden
        </div>
        <code className="break-all text-xs text-slate-400">{this.state.error.message}</code>
        <Button onClick={() => this.setState({ error: null })}>
          <RotateCcw className="h-4 w-4" /> Erneut versuchen
        </Button>
      </Card>
    );
  }
}
