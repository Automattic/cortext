import RelationRefChips from './RelationRefChips';
import { rowHref } from './relationUtils';
import { useDocumentPeekActions } from '../DocumentPeekProvider';
import { useCurrentViewMode } from '../CurrentViewModeContext';

// A relation's chips in the app: each opens its document in the peek, or in
// a new tab with a modified click.
export default function RelationReferences( { value } ) {
	const { openDocument } = useDocumentPeekActions();
	const currentViewMode = useCurrentViewMode();
	return (
		<RelationRefChips
			value={ value }
			hrefFor={ rowHref }
			onOpen={ ( ref ) =>
				openDocument( {
					id: ref.id,
					slug: ref.slug ?? '',
					postType: 'crtxt_document',
					collectionId: ref.collectionId,
					preferredMode: currentViewMode,
				} )
			}
		/>
	);
}
