/**
 * Tests for `src/documents/invalidation.js`.
 */
import {
	HOME_FALLBACK_QUERY,
	POST_TYPE,
} from '../../../src/components/page-queries';
import {
	DOCUMENT_POST_TYPE,
	collectionSearchQuery,
	traitPickerQuery,
} from '../../../src/collections';
import {
	afterDocumentTrash,
	afterImport,
	applyInvalidationPack,
} from '../../../src/documents/invalidation';

it( 'gives an empty workspace its home once an import adds documents', () => {
	const invalidateResolution = jest.fn();

	applyInvalidationPack( invalidateResolution, afterImport );

	expect( invalidateResolution ).toHaveBeenCalledWith( 'getEntityRecords', [
		'postType',
		POST_TYPE,
		HOME_FALLBACK_QUERY,
	] );
} );

describe( 'afterDocumentTrash', () => {
	it( 'refreshes the home fallback so it cannot point at a hidden document', () => {
		const invalidateResolution = jest.fn();

		applyInvalidationPack( invalidateResolution, afterDocumentTrash );

		expect( invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecords',
			[ 'postType', POST_TYPE, HOME_FALLBACK_QUERY ]
		);
	} );

	it( 'refreshes the collection pickers so a trashed or restored collection does not linger or stay missing', () => {
		const invalidateResolution = jest.fn();

		applyInvalidationPack( invalidateResolution, afterDocumentTrash );

		expect( invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecords',
			[ 'postType', DOCUMENT_POST_TYPE, collectionSearchQuery( '' ) ]
		);
		expect( invalidateResolution ).toHaveBeenCalledWith(
			'getEntityRecords',
			[ 'postType', DOCUMENT_POST_TYPE, traitPickerQuery( 1, '' ) ]
		);
	} );
} );
