// Both clients and the server identify the assignment that was actually displayed.
// Progress, comments, submission and approval do not change its identity.
export const receiptKey64 = (owner, date, id) => JSON.stringify([owner, date, id]);
export const version64 = (task, date = '') => JSON.stringify(date
  ? [task.created, task.v, task.group, task.text, task.project, task.ep, task.shot59, task.shotNote60]
  : [task.owner, task.created, task.assignedAt, task.title, task.description, task.due]);
