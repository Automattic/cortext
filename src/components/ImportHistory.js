import { __, _n, sprintf } from '@wordpress/i18n';
import { useEffect, useState } from '@wordpress/element';
import { humanTimeDiff } from '@wordpress/date';
import {
	Button,
	Card,
	CardBody,
	Notice,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
} from '@wordpress/components';
import { useNavigate } from '@tanstack/react-router';

import {
	documentCount,
	documentDetail,
	fetchImports,
	reasonLabel,
} from './importReport';
import { documentTitle, listIconForRecord } from '../documents';

/**
 * The site's recent imports, each with what it couldn't bring across and
 * links to the documents to fix by hand. Renders nothing until there's an
 * import to show.
 *
 * @param {Object} props
 * @param {number} props.refreshKey Changes when an import stops, to load
 *                                  the list again.
 */
export default function ImportHistory( { refreshKey } ) {
	const [ imports, setImports ] = useState( [] );
	const [ failed, setFailed ] = useState( false );

	useEffect( () => {
		let cancelled = false;
		fetchImports()
			.then( ( list ) => {
				if ( ! cancelled ) {
					setImports( list );
					setFailed( false );
				}
			} )
			.catch( () => {
				if ( ! cancelled ) {
					setFailed( true );
				}
			} );
		return () => {
			cancelled = true;
		};
	}, [ refreshKey ] );

	if ( failed ) {
		return (
			<Notice status="error" isDismissible={ false }>
				{ __( 'Couldn’t load recent imports.', 'cortext' ) }
			</Notice>
		);
	}
	if ( ! imports.length ) {
		return null;
	}

	return (
		<section className="cortext-import-pane__section cortext-import-history">
			<Heading level={ 3 }>{ __( 'Recent imports', 'cortext' ) }</Heading>
			<ul className="cortext-import-history__list">
				{ imports.map( ( item ) => (
					<ImportItem key={ item.id } item={ item } />
				) ) }
			</ul>
		</section>
	);
}

function ImportItem( { item } ) {
	const collectionId = item.collection?.id ?? 0;

	let status = sprintf(
		/* translators: %d: documents imported */
		_n(
			'%d document imported.',
			'%d documents imported.',
			item.processed,
			'cortext'
		),
		item.processed
	);
	if ( item.status === 'error' ) {
		status +=
			' ' +
			( item.message || __( 'Couldn’t finish the import.', 'cortext' ) );
	} else if ( ! item.skipped.length ) {
		status += ' ' + __( 'Everything came across.', 'cortext' );
	}

	return (
		<li className="cortext-import-history__item">
			<Card size="small">
				<CardBody>
					<div className="cortext-import-history__header">
						{ item.collection ? (
							<DocumentLink
								document={ item.collection }
								collectionId={ collectionId }
							/>
						) : (
							<Text className="cortext-import-history__gone">
								{ __(
									'A collection that’s gone now',
									'cortext'
								) }
							</Text>
						) }
						{ item.finished_at && (
							<Text variant="muted">
								{ humanTimeDiff( item.finished_at ) }
							</Text>
						) }
					</div>
					<Text
						variant="muted"
						className="cortext-import-history__status"
					>
						{ status }
					</Text>
					{ item.skipped.map( ( group ) => (
						<ReasonGroup
							key={ group.reason }
							group={ group }
							collectionId={ collectionId }
						/>
					) ) }
				</CardBody>
			</Card>
		</li>
	);
}

function ReasonGroup( { group, collectionId } ) {
	const listed = group.documents.reduce(
		( sum, document ) => sum + documentCount( document ),
		0
	);
	const rest = group.count - listed;

	return (
		<div className="cortext-import-history__reason">
			<Text className="cortext-import-history__reason-label">
				{ reasonLabel( group.reason, group.count ) }
			</Text>
			<ul className="cortext-import-history__documents">
				{ group.documents.map( ( document ) => {
					const detail = documentDetail( group.reason, document );
					return (
						<li key={ document.id }>
							<DocumentLink
								document={ document }
								collectionId={ collectionId }
							/>
							{ detail && (
								<Text
									variant="muted"
									className="cortext-import-history__detail"
								>
									{ detail }
								</Text>
							) }
						</li>
					);
				} ) }
			</ul>
			{ rest > 0 && (
				<Text variant="muted" className="cortext-import-history__rest">
					{ group.documents.length
						? sprintf(
								/* translators: %d: how many more things the list above leaves out */
								_n(
									'And %d more not listed here.',
									'And %d more not listed here.',
									rest,
									'cortext'
								),
								rest
						  )
						: __(
								'In documents you can’t open from here, like ones in Trash.',
								'cortext'
						  ) }
				</Text>
			) }
		</div>
	);
}

function DocumentLink( { document, collectionId } ) {
	const navigate = useNavigate();
	// Enough of a record for the list icon: the import's collection, a
	// document in a collection, or a page.
	const record = {
		icon: document.icon,
		cortext_defines_trait: document.id === collectionId,
		cortext_in_tree: ! document.collection,
	};

	return (
		<Button
			className="cortext-import-history__link"
			variant="tertiary"
			size="compact"
			onClick={ () =>
				navigate( { to: '/$', params: { _splat: document.path } } )
			}
		>
			<span className="cortext-import-history__icon" aria-hidden="true">
				{ listIconForRecord( record, 16 ) }
			</span>
			{ documentTitle( document ) }
		</Button>
	);
}
