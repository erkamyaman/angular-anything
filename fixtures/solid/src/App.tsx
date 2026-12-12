import { createMemo, createSignal, For } from 'solid-js';
import { createStore, reconcile } from 'solid-js/store';
import { type Task, TaskRow } from './TaskRow';

type Filter = 'all' | 'active' | 'done';

declare global {
  interface Window {
    __aa?: { emit(name: string, payload: unknown): void };
  }
}

const filters: [Filter, string][] = [
  ['all', 'All'],
  ['active', 'Active'],
  ['done', 'Done'],
];

function loadTasks(): Task[] {
  const stored = localStorage.getItem('tasks');
  if (stored) return JSON.parse(stored);
  return [
    { id: 1, title: 'Buy milk', done: false },
    { id: 2, title: 'Write report', done: true },
  ];
}

export function App() {
  const [tasks, setTasks] = createStore<Task[]>(loadTasks());
  const [filter, setFilter] = createSignal<Filter>('all');
  const [expanded, setExpanded] = createSignal(false);
  const [loading, setLoading] = createSignal(false);
  const [suggestions, setSuggestions] = createSignal<string[]>([]);
  const [toast, setToast] = createSignal('');
  let input!: HTMLInputElement;
  let toastTimer: number | undefined;

  const visible = createMemo(() => tasks.filter((task) => filter() === 'all' || task.done === (filter() === 'done')));
  const left = createMemo(() => tasks.filter((task) => !task.done).length);

  // reconcile keeps the row of a task that is still there, so a toggle does not rebuild it and focus stays
  function save(next: Task[]) {
    setTasks(reconcile(next));
    localStorage.setItem('tasks', JSON.stringify(next));
  }

  function add(event: SubmitEvent) {
    event.preventDefault();
    const title = input.value.trim();
    if (!title) return;
    const id = Math.max(0, ...tasks.map((task) => task.id)) + 1;
    save([...tasks, { id, title, done: false }]);
    input.value = '';
    input.focus();
    fetch('/api/tasks', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    setToast('Task added');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => setToast(''), 2000);
    window.__aa?.emit('taskAdded', { id, title });
  }

  function toggle(id: number, done: boolean) {
    save(tasks.map((task) => (task.id === id ? { ...task, done } : task)));
    window.__aa?.emit('taskToggled', { id, done });
  }

  function remove(id: number) {
    save(tasks.filter((task) => task.id !== id));
    input.focus();
    window.__aa?.emit('taskDeleted', { id });
  }

  function selectFilter(next: Filter) {
    setFilter(next);
    window.__aa?.emit('filterChanged', { filter: next });
  }

  async function loadSuggestions() {
    setLoading(true);
    const response = await fetch('/api/suggestions');
    setSuggestions(await response.json());
    setLoading(false);
  }

  return (
    <main class="app">
      <h1>Tasks</h1>
      <form class="add" aria-label="Add task" onSubmit={add}>
        <label for="new-task">New task</label>
        <input ref={input} id="new-task" name="title" type="text" required />
        <button type="submit" class="btn btn-primary">
          Add
        </button>
      </form>
      <div class="filters" role="tablist" aria-label="Filter">
        <For each={filters}>
          {([value, label]) => (
            <button
              type="button"
              role="tab"
              aria-selected={filter() === value}
              class={filter() === value ? 'tab is-active' : 'tab'}
              onClick={() => selectFilter(value)}
            >
              {label}
            </button>
          )}
        </For>
      </div>
      <ul class="tasks" aria-label="Tasks">
        <For each={visible()}>{(task) => <TaskRow task={task} onToggle={toggle} onDelete={remove} />}</For>
      </ul>
      <p class="count" aria-live="polite">{`${left()} ${left() === 1 ? 'task' : 'tasks'} left`}</p>
      <button
        type="button"
        class="btn details-toggle"
        aria-expanded={expanded()}
        aria-controls="details"
        onClick={() => setExpanded(!expanded())}
      >
        Details
      </button>
      <section id="details" class="details" hidden={!expanded()}>
        <p>Tasks are stored in this browser.</p>
      </section>
      <button
        type="button"
        class="btn load"
        disabled={loading()}
        aria-busy={loading() || undefined}
        onClick={loadSuggestions}
      >
        Load suggestions
      </button>
      <ul class="suggestions" aria-label="Suggestions">
        <For each={suggestions()}>{(suggestion) => <li>{suggestion}</li>}</For>
      </ul>
      <div class="toast" role="status">{toast()}</div>
    </main>
  );
}
