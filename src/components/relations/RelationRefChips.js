import { Dropdown } from '@wordpress/components';
import { __, _n, sprintf } from '@wordpress/i18n';
import { Icon, box as archiveIcon } from '@wordpress/icons';

import RelationIcon from './RelationIcon';
import {
	archivedRelationLabel,
	isArchivedRelationRef,
	relationTitle,
	shouldUseNativeLink,
} from './relationUtils';
import { collectionColorStyle } from '../../documents/collectionColor';

// The chips for the documents a relation links to: a link to `hrefFor( ref )`
// for each, or a plain chip without the icon where it returns nothing, and
// `+N` past two.
// `onOpen` takes plain clicks, as the app's peek does; modified clicks and
// pages without it follow the link.
// With `expandable`, the count is a button that lists every document, for
// places with no other way to see the ones it stands for.
export default function RelationRefChips( {
	value,
	hrefFor,
	onOpen,
	expandable = false,
} ) {
	const refs = Array.isArray( value ) ? value : [ value ];
	// Without an ID, it stands for the documents the reader can't open.
	const populated = refs.filter(
		( ref ) => ref && ( ref.id || ref.title?.raw )
	);
	if ( populated.length === 0 ) {
		return '';
	}
	const overflowCount = Math.max( 0, populated.length - 2 );
	const chips = populated.map( ( ref ) => {
		const title = relationTitle( ref );
		const isArchived = isArchivedRelationRef( ref );
		const href = ref.id ? hrefFor( ref ) : '';
		const Tag = href ? 'a' : 'span';
		return (
			<Tag
				key={ ref.id }
				className={
					isArchived
						? 'cortext-relation-ref cortext-relation-ref--archived'
						: 'cortext-relation-ref'
				}
				title={ isArchived ? __( 'Archived', 'cortext' ) : undefined }
				aria-label={
					isArchived ? archivedRelationLabel( title ) : undefined
				}
				href={ href || undefined }
				style={ collectionColorStyle( ref.collectionColor ) }
				target={ href ? '_top' : undefined }
				onClick={
					href
						? ( event ) => {
								event.stopPropagation();
								if (
									! onOpen ||
									shouldUseNativeLink( event )
								) {
									return;
								}
								event.preventDefault();
								onOpen( ref );
						  }
						: undefined
				}
			>
				{ isArchived ? (
					<Icon
						className="cortext-relation-ref__icon"
						icon={ archiveIcon }
					/>
				) : null }
				{ /* Readers get no icon for a document they can't open. */ }
				{ href && ! isArchived ? (
					<RelationIcon refRecord={ ref } />
				) : null }
				<span className="cortext-relation-ref__title">{ title }</span>
			</Tag>
		);
	} );
	const more = {
		className: 'cortext-relation-ref-more',
		// The ones the count stands for, where they're hidden.
		title: populated.slice( 2 ).map( relationTitle ).join( ', ' ),
		'aria-label': sprintf(
			/* translators: %d: number of hidden relation references */
			_n(
				'%d more relation',
				'%d more relations',
				overflowCount,
				'cortext'
			),
			overflowCount
		),
		children: sprintf(
			/* translators: %d: number of hidden relation references */
			__( '+%d', 'cortext' ),
			overflowCount
		),
	};
	return (
		<span className="cortext-relation-refs">
			{ chips }
			{ overflowCount > 0 && ! expandable ? <span { ...more } /> : null }
			{ overflowCount > 0 && expandable ? (
				<Dropdown
					popoverProps={ { placement: 'bottom-start' } }
					renderToggle={ ( { isOpen, onToggle, onClose } ) => (
						<button
							type="button"
							{ ...more }
							aria-expanded={ isOpen }
							// The list may hold nothing to focus, so the button
							// closes it on Escape itself.
							onKeyDown={ ( event ) => {
								if ( isOpen && event.key === 'Escape' ) {
									onClose();
								}
							} }
							onClick={ ( event ) => {
								event.stopPropagation();
								onToggle();
							} }
						/>
					) }
					renderContent={ () => (
						<span className="cortext-relation-refs cortext-relation-refs--all">
							{ chips }
						</span>
					) }
				/>
			) : null }
		</span>
	);
}
