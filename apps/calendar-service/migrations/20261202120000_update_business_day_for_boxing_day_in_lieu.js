const TABLE_NAME = 'calendar_dates';

// When Christmas is on a Sunday, the Paid holidays directive (https://www.alberta.ca/paid-holidays-directive) observes
// Boxing Day on Tuesday, December 27. 20231212181434_update_is_in_lieu_date.js made that date an in-lieu day but left it
// a business day.
const IN_LIEU_BUSINESS_DAYS = [20221227, 20331227, 20391227, 20441227];

async function setBusinessDay(knex, isBusinessDay) {
  await knex(TABLE_NAME)
    .whereIn('id', IN_LIEU_BUSINESS_DAYS)
    .where({ is_in_lieu_day: true, is_weekend: false, is_holiday: false })
    .update({ is_business_day: isBusinessDay });
}

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  await setBusinessDay(knex, false);
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await setBusinessDay(knex, true);
};
