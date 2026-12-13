// Скасувати / повторити: зберігаємо знімки моделі (рядки JSON).

const LIMIT = 100;

export class History {
  constructor() {
    this.past = [];
    this.future = [];
  }

  // Викликати перед кожною зміною карти.
  record(snapshot) {
    this.past.push(snapshot);
    if (this.past.length > LIMIT) this.past.shift();
    this.future = [];
  }

  undo(current) {
    if (!this.past.length) return null;
    this.future.push(current);
    return this.past.pop();
  }

  redo(current) {
    if (!this.future.length) return null;
    this.past.push(current);
    return this.future.pop();
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
}
