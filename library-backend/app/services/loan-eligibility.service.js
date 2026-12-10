const { Loan } = require('../models');

const ACTIVE_LOAN_STATUSES = ['pending', 'approved', 'borrowing', 'overdue'];
const ACTIVE_ITEM_STATUSES = ['pending', 'borrowing'];

function withSession(query, session) {
  return session ? query.session(session) : query;
}

async function getActiveLoans(readerId, session) {
  const query = Loan.find({
    reader: readerId,
    status: { $in: ACTIVE_LOAN_STATUSES },
  }).select('status items.book items.status items.titleSnapshot');

  return withSession(query, session).lean();
}

function countOutstandingBooks(loans) {
  return loans.reduce((total, loan) => total + loan.items.filter((item) => (
    ACTIVE_ITEM_STATUSES.includes(item.status)
  )).length, 0);
}

async function getBlockedBookIds(readerId, bookIds, activeLoans, session) {
  const blocked = new Set();

  for (const loan of activeLoans) {
    for (const item of loan.items) {
      if (ACTIVE_ITEM_STATUSES.includes(item.status) && bookIds.has(String(item.book))) {
        blocked.add(String(item.book));
      }
    }
  }

  const lostQuery = Loan.find({
    reader: readerId,
    items: {
      $elemMatch: {
        book: { $in: [...bookIds] },
        status: 'lost',
      },
    },
  }).select('items.book items.status');
  const lostLoans = await withSession(lostQuery, session).lean();

  for (const loan of lostLoans) {
    for (const item of loan.items) {
      if (item.status === 'lost' && bookIds.has(String(item.book))) {
        blocked.add(String(item.book));
      }
    }
  }

  return blocked;
}

module.exports = {
  ACTIVE_LOAN_STATUSES,
  getActiveLoans,
  countOutstandingBooks,
  getBlockedBookIds,
};
