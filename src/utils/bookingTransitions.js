const VALID_TRANSITIONS = {
  Requested: ['Accepted', 'Cancelled'],
  Accepted: ['On the way', 'Cancelled'],
  'On the way': ['In Progress'],
  'In Progress': ['Completed'],
  Completed: [],
  Cancelled: []
};

function canTransitionStatus(currentStatus, nextStatus, actorRole) {
  const allowedNext = VALID_TRANSITIONS[currentStatus] || [];
  if (!allowedNext.includes(nextStatus)) {
    return {
      ok: false,
      reason: `Cannot transition booking from "${currentStatus}" to "${nextStatus}".`
    };
  }

  // Role-specific guards on lifecycle transitions
  if (nextStatus === 'Cancelled') {
    if (actorRole === 'customer' && !['Requested', 'Accepted'].includes(currentStatus)) {
      return { ok: false, reason: 'Customers can only cancel Requested or Accepted bookings.' };
    }
    if (!['customer', 'provider', 'admin'].includes(actorRole)) {
      return { ok: false, reason: 'Unauthorized role for cancellation.' };
    }
    return { ok: true };
  }

  // Advancing job progress is reserved for assigned/verified provider or admin
  if (['Accepted', 'On the way', 'In Progress', 'Completed'].includes(nextStatus)) {
    if (!['provider', 'admin'].includes(actorRole)) {
      return { ok: false, reason: 'Only providers or admins can advance job progress.' };
    }
  }

  return { ok: true };
}

module.exports = {
  VALID_TRANSITIONS,
  canTransitionStatus
};
