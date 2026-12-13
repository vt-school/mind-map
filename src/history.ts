// Скасувати / повторити: зберігаємо знімки моделі (рядки JSON).

const LIMIT = 100;

export class History {
  private past: string[] = [];
  private future: string[] = [];

  /** Викликати перед кожною зміною карти. */
  record(snapshot: string): void {
    this.past.push(snapshot);
    if (this.past.length > LIMIT) this.past.shift();
    this.future = [];
  }

  undo(current: string): string | null {
    const prev = this.past.pop();
    if (prev === undefined) return null;
    this.future.push(current);
    return prev;
  }

  redo(current: string): string | null {
    const next = this.future.pop();
    if (next === undefined) return null;
    this.past.push(current);
    return next;
  }

  /** Інша карта — інша історія. */
  clear(): void { this.past = []; this.future = []; }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
}
