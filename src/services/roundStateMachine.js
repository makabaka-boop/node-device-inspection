/** 轮次状态机：只允许相邻流转，禁止 scheduled 直接跳到 closed 等跨级操作。 */
const TRANSITIONS = {
  scheduled: ['in_progress'],
  in_progress: ['submitted'],
  submitted: ['closed'],
  closed: [],
};

const TIME_FIELD = {
  in_progress: 'started_at',
  submitted: 'submitted_at',
  closed: 'closed_at',
};

function canTransition(from, to) {
  return (TRANSITIONS[from] || []).includes(to);
}

module.exports = { TRANSITIONS, TIME_FIELD, canTransition };
