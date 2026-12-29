import { __ } from '@wordpress/i18n';

/**
 * What a collection calls the title of its documents, such as "Recipe".
 *
 * @param {?string} name The collection's `cortext_title_name`.
 * @return {string} Label for the title, "Title" when the name is empty.
 */
export function titlePropertyLabel( name ) {
	return name?.trim() || __( 'Title', 'cortext' );
}

/**
 * Puts the title in front of a document's properties.
 *
 * @param {Object[]} fields The document's property fields.
 * @param {?string}  name   The collection's `cortext_title_name`.
 * @return {Object[]} The fields with the title first.
 */
export function withTitleProperty( fields, name ) {
	return [
		{
			id: 'title',
			label: titlePropertyLabel( name ),
			cortextType: 'title',
			editable: true,
			getValue: ( { item } ) =>
				item?.title?.raw ?? item?.title?.rendered ?? '',
		},
		...fields,
	];
}

/**
 * What the title is called among a document's properties.
 *
 * @param {?Object[]} fields The document's property fields, if it has any.
 * @return {string} Label for the title.
 */
export function titleLabelIn( fields ) {
	return titlePropertyLabel(
		fields?.find( ( field ) => field.id === 'title' )?.label
	);
}
