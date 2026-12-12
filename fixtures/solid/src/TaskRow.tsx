export type Task = { id: number; title: string; done: boolean };

type Props = {
  task: Task;
  onToggle: (id: number, done: boolean) => void;
  onDelete: (id: number) => void;
};

export function TaskRow(props: Props) {
  const id = () => `task-${props.task.id}`;
  return (
    <li class={props.task.done ? 'task is-done' : 'task'}>
      <input
        type="checkbox"
        id={id()}
        checked={props.task.done}
        onChange={() => props.onToggle(props.task.id, !props.task.done)}
      />
      <label for={id()}>{props.task.title}</label>
      <button
        type="button"
        class="btn btn-icon"
        aria-label={`Delete ${props.task.title}`}
        onClick={() => props.onDelete(props.task.id)}
      >
        ×
      </button>
    </li>
  );
}
