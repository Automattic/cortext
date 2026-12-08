import { store as coreStore } from '@wordpress/core-data';

import AddFieldPopover from './AddFieldPopover';
import FocusOnMount from '../FocusOnMount';
import { CollectionFieldsProvider } from '../CollectionFieldsContext';
import { DOCUMENT_POST_TYPE } from '../../collections';
import { selectCurrentPostReadOnlyState } from '../../documents/readOnlyStore';
import { newPropertyScope } from '../../documents/traits';

/**
 * Whether a property can be added to a collection from the open document:
 * the document isn't read-only, and the user can edit the collection, which
 * isn't locked.
 *
 * @param {Function} select       Registry select function.
 * @param {number}   collectionId Collection that would get the property.
 * @return {boolean} True when "Add property" can be offered for it.
 */
export function canAddPropertyTo( select, collectionId ) {
	const core = select( coreStore );
	return (
		selectCurrentPostReadOnlyState( select ) === null &&
		core.canUser( 'update', {
			kind: 'postType',
			name: DOCUMENT_POST_TYPE,
			id: collectionId,
		} ) === true &&
		! core.getEntityRecord( 'postType', DOCUMENT_POST_TYPE, collectionId )
			?.cortext_frozen
	);
}

// The new-property form for one trait, opened from a document: it says that
// every document with the trait gets the property. It takes focus when it
// mounts, because it replaces other popover content in place. The document
// editor does not mount the collection field context, but AddFieldPopover
// needs it for relation and rollup targets.
export default function AddPropertyForm( { collection, onCreate } ) {
	return (
		<FocusOnMount>
			<CollectionFieldsProvider collectionId={ collection.id }>
				<AddFieldPopover
					collectionId={ collection.id }
					scope={ newPropertyScope(
						collection.singular_name,
						collection.title
					) }
					onCreate={ onCreate }
				/>
			</CollectionFieldsProvider>
		</FocusOnMount>
	);
}
