'use strict';

const AppError = require('../utils/AppError');

function parseStrictPositiveInt(value, fieldName, min = 1, max = 100000) {
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new AppError(`${fieldName} must be a whole number between ${min} and ${max}.`, 400, 'VALIDATION_ERROR');
  }
  return num;
}

function validateCreatePresentation(body) {
  const presenterId = parseStrictPositiveInt(body.presenterId, 'Presenter user ID', 1, 100000000);
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const description = typeof body.description === 'string' ? body.description.trim() : '';

  if (title.length < 2 || title.length > 160) {
    throw new AppError('Presentation title must be between 2 and 160 characters.', 400, 'VALIDATION_ERROR');
  }
  if (description.length > 2000) {
    throw new AppError('Presentation description cannot exceed 2000 characters.', 400, 'VALIDATION_ERROR');
  }

  const presentationOrder = parseStrictPositiveInt(body.presentationOrder, 'Presentation order', 1, 10000);
  const durationSeconds =
    body.durationSeconds !== undefined
      ? parseStrictPositiveInt(body.durationSeconds, 'Duration (seconds)', 10, 3600)
      : 180;
  const understandingPeriodSeconds =
    body.understandingPeriodSeconds !== undefined
      ? parseStrictPositiveInt(body.understandingPeriodSeconds, 'Understanding period (seconds)', 0, 600)
      : 30;

  return {
    presenterId,
    title,
    description,
    presentationOrder,
    durationSeconds,
    understandingPeriodSeconds
  };
}

function validateUpdatePresentation(body) {
  const updates = {};

  if (body.presenterId !== undefined) {
    updates.presenterId = parseStrictPositiveInt(body.presenterId, 'Presenter user ID', 1, 100000000);
  }
  if (body.title !== undefined) {
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (title.length < 2 || title.length > 160) {
      throw new AppError('Presentation title must be between 2 and 160 characters.', 400, 'VALIDATION_ERROR');
    }
    updates.title = title;
  }
  if (body.description !== undefined) {
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    if (description.length > 2000) {
      throw new AppError('Presentation description cannot exceed 2000 characters.', 400, 'VALIDATION_ERROR');
    }
    updates.description = description;
  }
  if (body.presentationOrder !== undefined) {
    updates.presentationOrder = parseStrictPositiveInt(body.presentationOrder, 'Presentation order', 1, 10000);
  }
  if (body.durationSeconds !== undefined) {
    updates.durationSeconds = parseStrictPositiveInt(body.durationSeconds, 'Duration (seconds)', 10, 3600);
  }
  if (body.understandingPeriodSeconds !== undefined) {
    updates.understandingPeriodSeconds = parseStrictPositiveInt(
      body.understandingPeriodSeconds,
      'Understanding period (seconds)',
      0,
      600
    );
  }

  if (Object.keys(updates).length === 0) {
    throw new AppError('At least one valid field is required to update presentation.', 400, 'VALIDATION_ERROR');
  }

  return updates;
}

module.exports = {
  validateCreatePresentation,
  validateUpdatePresentation
};
