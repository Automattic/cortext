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
import { caution, chevronDown, chevronRight, Icon } from '@wordpress/icons';
import { useNavigate } from '@tanstack/react-router';

import Character from './Character';
import {
	causeLines,
	documentCount,
	fetchImports,
	notInExportSummary,
	reasonLabel,
} from './importReport';
import {
	ImportJobLine,
	countsAgainstTotal,
	showsContent,
} from './ImportJobStatus';
import ReasonGroup from './ImportReasonGroup';
import {
	againSummary,
	markdownCauses,
	markdownDetail,
	markdownLabel,
} from './markdownReport';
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
	// Only one import has the character, however many there are: the one
	// that's running, or the last one that stopped.
	const current =
		jobs.find( ( job ) => job.status === 'running' ) ??
		jobs.find( ( job ) => job.status !== 'queued' );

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
					return (
						<ImportCard
							key={ job.key }
							character={
								<div className="cortext-import-history__character">
									{ job === current && (
										<Character
											state={ characterState( job ) }
										/>
									) }
								</div>
							}
						>
							{ item ? (
								<ImportItem
									item={ item }
									notes={ job.noteLines }
									isOpen
								/>
							) : (
								<JobItem job={ job } />
							) }
						</ImportCard>
					);
				} ) }
				{ ( showAll ? earlier : earlier.slice( 0, EARLIER_SHOWN ) ).map(
					( item ) => (
						<ImportCard key={ item.id }>
							<ImportItem item={ item } />
						</ImportCard>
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

function characterState( job ) {
	if ( job.status === 'error' ) {
		return 'failed';
	}
	return job.status === 'done' ? 'done' : 'importing';
}

// One import in the list. The ones started here keep room for the character
// even while another one has it, so nothing moves when it changes place.
function ImportCard( { character, children } ) {
	return (
		<li className="cortext-import-history__item">
			<Card size="small">
				<CardBody>
					{ character ? (
						<div className="cortext-import-history__started">
							{ character }
							<div className="cortext-import-history__body">
								{ children }
							</div>
						</div>
					) : (
						children
					) }
				</CardBody>
			</Card>
		</li>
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
	if ( showsContent( job ) && job.contentTotal ) {
		percent = Math.round(
			( 100 * ( job.contentDone ?? 0 ) ) / job.contentTotal
		);
	} else if ( countsAgainstTotal( job ) ) {
		percent = Math.round( ( 100 * ( job.processed ?? 0 ) ) / job.total );
	}
	percent = job.percent ?? percent;

	return (
		<>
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
		</>
	);
}

// How each source words what it couldn't bring across.
const NOTION_WORDS = { label: reasonLabel, causes: causeLines };
const MARKDOWN_WORDS = {
	label: markdownLabel,
	causes: markdownCauses,
	detail: markdownDetail,
};
const wordsFor = ( item ) =>
	item.source === 'markdown' ? MARKDOWN_WORDS : NOTION_WORDS;

// What an import couldn't bring across: what needs a look, and the rest.
function splitReport( item ) {
	const fixable = [];
	const info = [];
	for ( const group of item.skipped ) {
		// The status says it; every collection would be listed here.
		if ( group.reason === 'views_not_in_export' ) {
			continue;
		}
		const [ toFix, rest ] = splitByAction( group, wordsFor( item ).causes );
		if ( toFix ) {
			fixable.push( toFix );
		}
		if ( rest ) {
			info.push( rest );
		}
	}
	return { fixable, info };
}

/**
 * What an import couldn't bring across, for a screen that already says how it
 * went. Renders nothing when everything came in.
 *
 * @param {Object} props
 * @param {Object} props.item Import from the recent ones.
 */
export function ImportReport( { item } ) {
	const { fixable, info } = splitReport( item );
	return (
		<>
			<Attention groups={ fixable } words={ wordsFor( item ) } />
			<GoodToKnow groups={ info } words={ wordsFor( item ) } />
		</>
	);
}

function Attention( { groups, words } ) {
	return (
		groups.length > 0 && (
			<div className="cortext-import-history__attention">
				{ groups.map( ( group ) => (
					<ReasonGroup
						key={ group.reason }
						group={ group }
						{ ...words }
						renderDocument={ renderDocument }
					/>
				) ) }
			</div>
		)
	);
}

function GoodToKnow( { groups, notes = [], words, isOpen = false } ) {
	const [ showInfo, setShowInfo ] = useState( isOpen );
	if ( ! groups.length && ! notes.length ) {
		return null;
	}
	return (
		<>
			<Button
				className="cortext-import-history__toggle"
				variant="tertiary"
				size="compact"
				icon={ showInfo ? chevronDown : chevronRight }
				aria-expanded={ showInfo }
				onClick={ () => setShowInfo( ( open ) => ! open ) }
			>
				{ __( 'Good to know', 'cortext' ) }
			</Button>
			{ showInfo && (
				<div className="cortext-import-history__info">
					{ notes.map( ( note, index ) => (
						<Text
							key={ index }
							variant="muted"
							className="cortext-import-history__status"
						>
							{ note }
						</Text>
					) ) }
					{ groups.map( ( group ) => (
						<ReasonGroup
							key={ group.reason }
							group={ group }
							{ ...words }
							renderDocument={ renderDocument }
						/>
					) ) }
				</div>
			) }
		</>
	);
}

// What an import brought in, as a sentence.
function importedSummary( item ) {
	if ( item.updating ) {
		return item.source === 'markdown'
			? againSummary( item )
			: updateSummary( item );
	}
	return sprintf(
		/* translators: %d: documents imported */
		_n(
			'%d document imported.',
			'%d documents imported.',
			item.processed,
			'cortext'
		),
		item.processed
	);
}

function ImportItem( { item, notes = [], isOpen = false } ) {
	const { fixable, info } = splitReport( item );

	let status = importedSummary( item );
	if ( item.status === 'error' ) {
		status +=
			' ' +
			( item.message || __( 'Couldn’t finish the import.', 'cortext' ) );
	} else if ( ! item.skipped.length && ! notes.length ) {
		status += ' ' + __( 'Everything was imported.', 'cortext' );
	}
	const missing = notInExportSummary( item.skipped );
	if ( missing ) {
		status += ' ' + missing;
	}

	return (
		<>
			<div className="cortext-import-history__header">
				{ item.document ? (
					<DocumentLink document={ item.document } />
				) : (
					<Text className="cortext-import-history__gone">
						{ item.kind === 'page'
							? __( 'A page that’s gone now', 'cortext' )
							: __( 'A collection that’s gone now', 'cortext' ) }
					</Text>
				) }
				{ item.finished_at && (
					<Text variant="muted">
						{ humanTimeDiff( item.finished_at ) }
					</Text>
				) }
			</div>
			{ fixable.length > 0 ? (
				<>
					<div className="cortext-import-history__state">
						<Icon icon={ caution } size={ 20 } />
						<Text variant="muted">{ status }</Text>
						<Text>
							{ __( 'Some things need a look.', 'cortext' ) }
						</Text>
					</div>
					<Attention groups={ fixable } words={ wordsFor( item ) } />
				</>
			) : (
				<Text
					variant="muted"
					className="cortext-import-history__status"
				>
					{ status }
				</Text>
			) }
			<GoodToKnow
				groups={ info }
				notes={ notes }
				words={ wordsFor( item ) }
				isOpen={ isOpen }
			/>
		</>
	);
}

// Content that's missing from the site needs a look even when there's
// nothing to do about it.
const LOST = [ 'save_failed', 'unreadable', 'file_not_copied' ];

/**
 * Splits a reason's documents into the ones that need a look and the rest,
 * each with its own count. A reason that lost content needs a look as a
 * whole; otherwise a document needs one when any of its lines says what to
 * do. The split is by document, since the report doesn't count each line:
 * a document with one line to act on brings its other lines along.
 *
 * @param {Object}   group  Reason group from the report.
 * @param {Function} causes Gives the lines saying why, as the source words
 *                          them.
 * @return {Array<Object|null>} `[ toFix, rest ]`, either null when empty.
 */
function splitByAction( group, causes ) {
	if ( LOST.includes( group.reason ) ) {
		return [ group, null ];
	}
	const toFix = [];
	const rest = [];
	for ( const document of group.documents ) {
		const lines = causes( group.reason, document );
		( lines.some( ( line ) => line.action ) ? toFix : rest ).push(
			document
		);
	}
	if ( ! toFix.length ) {
		return [ null, group ];
	}
	// What the report counts but doesn't list stays with the listed
	// documents it sits beside, for the "And N more" line.
	if ( ! rest.length ) {
		return [ group, null ];
	}
	const count = toFix.reduce(
		( sum, document ) => sum + documentCount( document ),
		0
	);
	return [
		{ ...group, count, documents: toFix },
		{ ...group, count: group.count - count, documents: rest },
	];
}

function renderDocument( document ) {
	return <DocumentLink document={ document } />;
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
