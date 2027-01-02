// Properties added from this page. Their new column is a change someone made,
// unlike the ones a table makes by itself to follow the collection.
const addedFieldIds = new Set();

/**
 * @param {string|null} fieldId DataViews key of a property that was just added.
 */
export function rememberAddedField( fieldId ) {
	addedFieldIds.add( fieldId );
}

/**
 * @param {string} fieldId DataViews key.
 * @return {boolean} Whether the property was added from this page.
 */
export function wasFieldAddedHere( fieldId ) {
	return addedFieldIds.has( fieldId );
}
