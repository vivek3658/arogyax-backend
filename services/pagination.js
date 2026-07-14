/**
 * Cursor-based pagination utility for Mongoose
 * Rejects high offset bounds to ensure high performance and stable memory utilization.
 */
export async function paginate({
  model,
  query = {},
  limit = 10,
  nextCursor = null,
  sortField = '_id',
  sortOrder = -1 // -1 for desc (default for audits/history), 1 for asc
}) {
  const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100); // clamp limit [1, 100]
  const finalQuery = { ...query };

  if (nextCursor) {
    try {
      const decodedValue = Buffer.from(nextCursor, 'base64').toString('utf-8');
      
      if (sortField === '_id') {
        // Single field cursor on unique _id
        if (sortOrder === -1) {
          finalQuery._id = { $lt: decodedValue };
        } else {
          finalQuery._id = { $gt: decodedValue };
        }
      } else {
        // Compound cursor for sorting on non-unique fields (e.g., createdAt timestamp + _id for tie-breaking)
        const parts = decodedValue.split('_');
        if (parts.length === 2) {
          const [fieldValString, idVal] = parts;
          
          // Try to parse as date if sorting by a date field
          let fieldVal = fieldValString;
          if (!isNaN(Date.parse(fieldValString))) {
            fieldVal = new Date(fieldValString);
          }

          if (sortOrder === -1) {
            finalQuery.$or = [
              { [sortField]: { $lt: fieldVal } },
              { [sortField]: fieldVal, _id: { $lt: idVal } }
            ];
          } else {
            finalQuery.$or = [
              { [sortField]: { $gt: fieldVal } },
              { [sortField]: fieldVal, _id: { $gt: idVal } }
            ];
          }
        } else {
          throw new Error('Invalid cursor components');
        }
      }
    } catch (error) {
      throw new Error('Invalid next_cursor parameter.');
    }
  }

  // Fetch limit + 1 items to check if there is a next page
  const items = await model.find(finalQuery)
    .sort({ [sortField]: sortOrder, _id: sortOrder })
    .limit(parsedLimit + 1)
    .lean();

  const hasNextPage = items.length > parsedLimit;
  const results = hasNextPage ? items.slice(0, parsedLimit) : items;

  let next_cursor = null;
  if (hasNextPage && results.length > 0) {
    const lastItem = results[results.length - 1];
    let rawCursorVal;
    if (sortField === '_id') {
      rawCursorVal = lastItem._id.toString();
    } else {
      const val = lastItem[sortField];
      const valStr = val instanceof Date ? val.toISOString() : String(val);
      rawCursorVal = `${valStr}_${lastItem._id.toString()}`;
    }
    next_cursor = Buffer.from(rawCursorVal).toString('base64');
  }

  return {
    results,
    next_cursor,
    limit: parsedLimit
  };
}
