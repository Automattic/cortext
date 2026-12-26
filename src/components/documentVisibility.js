import apiFetch from '@wordpress/api-fetch';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

/**
 * Asks who can open and edit a document in Cortext.
 *
 * @param {number} postId Document ID.
 * @return {{status: string, data: ?Object}} `loading`, `ready` or `error`, and the response.
 */
export function useDocumentPeople( postId ) {
	const [ state, setState ] = useState( { status: 'loading' } );

	useEffect( () => {
		let isCurrent = true;
		apiFetch( { path: `/cortext/v1/documents/${ postId }/visibility` } )
			.then( ( data ) => {
				if ( isCurrent ) {
					setState( { status: 'ready', data } );
				}
			} )
			.catch( () => {
				if ( isCurrent ) {
					setState( { status: 'error' } );
				}
			} );
		return () => {
			isCurrent = false;
		};
	}, [ postId ] );

	return state;
}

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
