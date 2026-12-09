import { __, sprintf } from '@wordpress/i18n';

/**
 * Short tags shown next to a person in the "Who can see this document?" list.
 *
 * @param {Object}  person               Person from the visibility endpoint.
 * @param {boolean} person.isCurrentUser Whether this is the person asking.
 * @param {boolean} person.isAuthor      Whether they created the document.
 * @return {string[]} Tags, most personal first.
 */
export function personTags( { isCurrentUser, isAuthor } ) {
	const tags = [];
	if ( isCurrentUser ) {
		tags.push( __( 'You', 'cortext' ) );
	}
	if ( isAuthor ) {
		tags.push( __( 'Created it', 'cortext' ) );
	}
	return tags;
}

/**
 * How many people of a group the list leaves out.
 *
 * @param {Object}   group       Role group from the visibility endpoint.
 * @param {number}   group.total People in the group with access.
 * @param {Object[]} group.users People the endpoint listed.
 * @return {number} People not listed by name.
 */
export function hiddenCount( { total, users } ) {
	return Math.max( 0, total - users.length );
}

/**
 * Whether the web can see the document, and the sentence that says so.
 *
 * @param {Object}   data               Response from the visibility endpoint.
 * @param {boolean}  data.isPublic      Whether the document itself is published.
 * @param {Object[]} data.publicThrough Published collections that show it as a row.
 * @return {{isPublic: boolean, text: string}} Summary for the modal.
 */
export function visibilitySummary( { isPublic, publicThrough = [] } ) {
	if ( isPublic ) {
		return {
			isPublic: true,
			text: __(
				"It's published, so anyone on the web can see it. In Cortext, these people can open it:",
				'cortext'
			),
		};
	}
	if ( publicThrough.length > 0 ) {
		return {
			isPublic: true,
			text: sprintf(
				/* translators: %s: collection names, comma separated */
				__(
					"It isn't published itself, but anyone on the web can see it as a row of %s. In Cortext, these people can open it:",
					'cortext'
				),
				publicThrough
					.map( ( collection ) => collection.title )
					.join( ', ' )
			),
		};
	}
	return {
		isPublic: false,
		text: __(
			"It isn't published, so only these people can open it:",
			'cortext'
		),
	};
}

/**
 * Short label for how the web sees a document, for lists.
 *
 * @param {Object}   item            Document from the visibility overview.
 * @param {string}   item.visibility `public`, `through` or `private`.
 * @param {Object[]} item.through    Published collections that show it as a row.
 * @return {string} Label.
 */
export function visibilityLabel( { visibility, through = [] } ) {
	if ( visibility === 'public' ) {
		return __( 'Public', 'cortext' );
	}
	if ( visibility === 'through' ) {
		return sprintf(
			/* translators: %s: collection names, comma separated */
			__( 'Public as a row of %s', 'cortext' ),
			through.map( ( collection ) => collection.title ).join( ', ' )
		);
	}
	return __( 'Private', 'cortext' );
}
