import { useInstanceId } from '@wordpress/compose';
import { createContext, useContext } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { SUB_ITEMS_ERROR } from '../hooks/usePublicSubItems';
import DocumentIconView, { parseDocumentIcon } from './DocumentIconView';
import SubItemsToggle, { SubItemsLevel } from './SubItemsToggle';

// Set while a published view shows sub-items under their parent, see
// usePublicSubItems().
export const PublicSubItemsContext = createContext( null );

// A document's own icon before its title, as the app's tables and boards draw
// it. Those without one get none.
function TitleIcon( { item } ) {
	const icon = item?.meta?.cortext_document_icon;
	return parseDocumentIcon( icon ) ? (
		<span className="cortext-public-row-icon" aria-hidden="true">
			<DocumentIconView icon={ icon } imageUrl={ item.icon_url } />
		</span>
	) : null;
}

// Where a row's title or a related document's chip leads: its page, when
// readers can open it.
export const publicRowLink = ( ref ) =>
	/^https?:\/\//i.test( ref?.link ?? '' ) ? ref.link : '';

// A row's title in a published view. A row readers can open links to its page.
export default function PublicTitle( { item } ) {
	const subItems = useContext( PublicSubItemsContext );
	const levelId = useInstanceId( PublicTitle, 'cortext-public-title-level' );
	const depth = subItems?.depths.get( item?.id ) ?? 0;
	const text = item?.title?.rendered?.trim() || __( '(untitled)', 'cortext' );
	const link = publicRowLink( item );
	const label = link ? (
		<a
			className="cortext-public-row-link"
			href={ link }
			aria-describedby={ depth > 0 ? levelId : undefined }
		>
			{ text }
		</a>
	) : (
		text
	);
	const title = (
		<>
			<TitleIcon item={ item } />
			{ label }
		</>
	);
	if ( ! subItems ) {
		return title;
	}

	return (
		<div
			className="cortext-title-cell--nested"
			style={ { '--cortext-sub-item-depth': depth } }
			data-sub-item-depth={ depth }
		>
			<SubItemsToggle item={ item } subItems={ subItems } />
			<span className="cortext-public-title">
				{ title }
				{ subItems.failedIds.has( item?.id ) ? (
					<span className="cortext-public-title__error">
						{ SUB_ITEMS_ERROR }
					</span>
				) : null }
			</span>
			<SubItemsLevel id={ levelId } depth={ depth } />
		</div>
	);
}
