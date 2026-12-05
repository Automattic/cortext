import { __, _n, sprintf } from '@wordpress/i18n';
import { useEffect, useState } from '@wordpress/element';
import { humanTimeDiff } from '@wordpress/date';
import {
	Button,
	Card,
	CardBody,
	Notice,
	ProgressBar,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHeading as Heading,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalHStack as HStack,
	// eslint-disable-next-line @wordpress/no-unsafe-wp-apis
	__experimentalText as Text,
} from '@wordpress/components';
import { chevronDown, chevronRight } from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import {
	causeLines,
	documentCount,
	documentDetail,
	fetchImports,
	reasonLabel,
} from './importReport';
import { ImportJobLine } from './ImportJobStatus';
import { updateSummary } from './notionUpdateSummary';
import { documentTitle, listIconForRecord } from '../documents';

// Older imports shown before asking for the rest, so the list doesn't push
// what to import next out of sight.
const EARLIER_SHOWN = 3;

/**
 * The imports started here and the site's recent ones, in one list. One
 * that's running shows its progress; once the server has it, it shows like
 * the rest: what it couldn't bring across, with links to the documents to
 * fix by hand. Renders nothing until there's an import to show.
 *
 * @param {Object} props
 * @param {number} props.refreshKey Changes when an import stops, to load
 *                                  the list again.
 * @param {Array}  props.jobs       Imports started here, newest first, as
 *                                  `useImportActivity` keeps them.
 */
export default function ImportHistory( { refreshKey, jobs = [] } ) {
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

	const [ showAll, setShowAll ] = useState( false );
	const byId = new Map( imports.map( ( item ) => [ item.id, item ] ) );
	const started = new Set( jobs.map( ( job ) => job.job_id ) );
	const earlier = imports.filter( ( item ) => ! started.has( item.id ) );

	if ( ! jobs.length && ! earlier.length ) {
		return failed ? <LoadError /> : null;
	}

	return (
		<section className="cortext-import-pane__section cortext-import-history">
			<HStack>
				<Heading level={ 3 }>{ __( 'Imports', 'cortext' ) }</Heading>
				{ jobs.some(
					( job ) =>
						job.status === 'running' || job.status === 'queued'
				) && (
					<Text variant="muted" size="small">
						{ __(
							'Keep this tab open until they finish.',
							'cortext'
						) }
					</Text>
				) }
			</HStack>
			{ failed && <LoadError /> }
			<ul className="cortext-import-history__list">
				{ jobs.map( ( job ) => {
					const item =
						job.status !== 'running' && byId.get( job.job_id );
					return item ? (
						<ImportItem
							key={ job.key }
							item={ item }
							notes={ job.noteLines }
							isOpen
						/>
					) : (
						<JobItem key={ job.key } job={ job } />
					);
				} ) }
				{ ( showAll ? earlier : earlier.slice( 0, EARLIER_SHOWN ) ).map(
					( item ) => (
						<ImportItem key={ item.id } item={ item } />
					)
				) }
			</ul>
			{ ! showAll && earlier.length > EARLIER_SHOWN && (
				<div>
					<Button
						variant="tertiary"
						size="compact"
						onClick={ () => setShowAll( true ) }
					>
						{ sprintf(
							/* translators: %d: number of older imports not shown yet */
							_n(
								'Show %d more',
								'Show %d more',
								earlier.length - EARLIER_SHOWN,
								'cortext'
							),
							earlier.length - EARLIER_SHOWN
						) }
					</Button>
				</div>
			) }
		</section>
	);
}

function LoadError() {
	return (
		<Notice status="error" isDismissible={ false }>
			{ __( 'Couldn’t load recent imports.', 'cortext' ) }
		</Notice>
	);
}

// An import started here that the recent imports don't have yet: one
// waiting its turn, one running, or one that just stopped.
function JobItem( { job } ) {
	let percent;
	if ( job.phase === 'content' && job.contentTotal ) {
		percent = Math.round(
			( 100 * ( job.contentDone ?? 0 ) ) / job.contentTotal
		);
	} else if (
		( job.phase === 'pages' || job.phase === 'rows' ) &&
		job.total
	) {
		// Only an export knows its total while documents come in.
		percent = Math.round(
			( 100 * Math.min( job.processed ?? 0, job.total ) ) / job.total
		);
	}

	return (
		<li className="cortext-import-history__item">
			<Card size="small">
				<CardBody>
					<div className="cortext-import-history__header">
						<Text className="cortext-import-history__title">
							{ job.title }
						</Text>
						<ImportJobLine job={ job } />
					</div>
					{ job.status === 'running' && (
						<ProgressBar
							className="cortext-import-history__progress"
							value={ percent }
						/>
					) }
					{ job.status === 'error' && job.message && (
						<Text
							variant="muted"
							className="cortext-import-history__status"
						>
							{ job.message }
						</Text>
					) }
				</CardBody>
			</Card>
		</li>
	);
}

function ImportItem( { item, notes = [], isOpen = false } ) {
	const [ showSkipped, setShowSkipped ] = useState( isOpen );
	const skippedCount = item.skipped.reduce(
		( sum, group ) => sum + group.count,
		0
	);

	let status = item.updating
		? updateSummary( item )
		: sprintf(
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
	} else if ( ! item.skipped.length && ! notes.length ) {
		status += ' ' + __( 'Everything was imported.', 'cortext' );
	}

	return (
		<li className="cortext-import-history__item">
			<Card size="small">
				<CardBody>
					<div className="cortext-import-history__header">
						{ item.document ? (
							<DocumentLink document={ item.document } />
						) : (
							<Text className="cortext-import-history__gone">
								{ item.kind === 'page'
									? __( 'A page that’s gone now', 'cortext' )
									: __(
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
					{ notes.map( ( note, index ) => (
						<Text
							key={ index }
							variant="muted"
							className="cortext-import-history__status"
						>
							{ note }
						</Text>
					) ) }
					{ skippedCount > 0 && (
						<Button
							className="cortext-import-history__toggle"
							variant="tertiary"
							size="compact"
							icon={ showSkipped ? chevronDown : chevronRight }
							aria-expanded={ showSkipped }
							onClick={ () =>
								setShowSkipped( ( open ) => ! open )
							}
						>
							{ sprintf(
								/* translators: %d: number of things an import couldn't bring across */
								_n(
									'%d thing wasn’t fully imported',
									'%d things weren’t fully imported',
									skippedCount,
									'cortext'
								),
								skippedCount
							) }
						</Button>
					) }
					{ showSkipped &&
						item.skipped.map( ( group ) => (
							<ReasonGroup key={ group.reason } group={ group } />
						) ) }
				</CardBody>
			</Card>
		</li>
	);
}

function ReasonGroup( { group } ) {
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
					const causes = causeLines( group.reason, document );
					return (
						<li key={ document.id }>
							<div className="cortext-import-history__document">
								<DocumentLink document={ document } />
								{ detail && (
									<Text
										variant="muted"
										className="cortext-import-history__detail"
									>
										{ detail }
									</Text>
								) }
							</div>
							{ causes.length > 0 && (
								<ul className="cortext-import-history__causes">
									{ causes.map(
										( { text, action }, index ) => (
											<li key={ index }>
												<Text variant="muted">
													{ text }
												</Text>
												{ action && (
													<Text className="cortext-import-history__action">
														{ ' ' + action }
													</Text>
												) }
											</li>
										)
									) }
								</ul>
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

function DocumentLink( { document } ) {
	const navigate = useNavigate();
	// Enough of a record for the list icon: a collection, a document in a
	// collection, or a page.
	const record = {
		icon: document.icon,
		cortext_defines_trait: document.is_collection,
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
