import { __, _n, sprintf } from '@wordpress/i18n';
import { Icon, arrowUpRight, box as archiveIcon } from '@wordpress/icons';

import {
	archivedRelationLabel,
	isArchivedRelationRef,
	relationTitle,
	shouldUseNativeLink,
} from './relationUtils';
import { collectionColorStyle } from '../../documents/collectionColor';

// The chips for the documents a relation links to: a link to `hrefFor( ref )`
// for each, or a plain chip without the arrow where it returns nothing, and
// `+N` past two.
// `onOpen` takes plain clicks, as the app's peek does; modified clicks and
// pages without it follow the link.
export default function RelationRefChips( { value, hrefFor, onOpen } ) {
	const refs = Array.isArray( value ) ? value : [ value ];
	const populated = refs.filter( ( ref ) => ref && ref.id );
	if ( populated.length === 0 ) {
		return '';
	}
	const overflowCount = Math.max( 0, populated.length - 2 );
	return (
		<span className="cortext-relation-refs">
			{ populated.map( ( ref ) => {
				const title = relationTitle( ref );
				const isArchived = isArchivedRelationRef( ref );
				const href = hrefFor( ref );
				const Tag = href ? 'a' : 'span';
				return (
					<Tag
						key={ ref.id }
						className={
							isArchived
								? 'cortext-relation-ref cortext-relation-ref--archived'
								: 'cortext-relation-ref'
						}
						title={
							isArchived ? __( 'Archived', 'cortext' ) : undefined
						}
						aria-label={
							isArchived
								? archivedRelationLabel( title )
								: undefined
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
						{ /* The arrow says it opens, so only links get it. */ }
						{ href || isArchived ? (
							<Icon
								className="cortext-relation-ref__icon"
								icon={ isArchived ? archiveIcon : arrowUpRight }
							/>
						) : null }
						<span className="cortext-relation-ref__title">
							{ title }
						</span>
					</Tag>
				);
			} ) }
			{ overflowCount > 0 ? (
				<span
					className="cortext-relation-ref-more"
					// The ones the count stands for, where they're hidden.
					title={ populated
						.slice( 2 )
						.map( relationTitle )
						.join( ', ' ) }
					aria-label={ sprintf(
						/* translators: %d: number of hidden relation references */
						_n(
							'%d more relation',
							'%d more relations',
							overflowCount,
							'cortext'
						),
						overflowCount
					) }
				>
					{ sprintf(
						/* translators: %d: number of hidden relation references */
						__( '+%d', 'cortext' ),
						overflowCount
					) }
				</span>
			) : null }
		</span>
	);
}
