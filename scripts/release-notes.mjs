#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPE_LABELS = new Map( [
	[ 'type: enhancement', 'Enhancements' ],
	[ 'type: bug', 'Bug fixes' ],
	[ 'type: docs', 'Documentation' ],
	[ 'type: tooling', 'Tooling' ],
	[ 'type: dependencies', 'Dependencies' ],
	[ 'type: code quality', 'Code quality' ],
] );

const PUBLIC_TYPE_LABELS = new Set( [ 'type: enhancement', 'type: bug' ] );

const TYPE_ORDER = [
	'Enhancements',
	'Bug fixes',
	'Documentation',
	'Tooling',
	'Dependencies',
	'Code quality',
];

const AREA_LABELS = new Map( [
	[ 'area: canvas', 'Canvas' ],
	[ 'area: collections', 'Collections' ],
	[ 'area: desktop', 'Desktop' ],
	[ 'area: performance', 'Performance' ],
	[ 'area: publishing', 'Publishing' ],
	[ 'area: shell', 'Shell' ],
] );

const OTHER_AREA = 'Other';

const AREA_ORDER = [
	'Canvas',
	'Collections',
	'Shell',
	'Desktop',
	'Performance',
	'Publishing',
	OTHER_AREA,
];

function parseArgs() {
	const args = process.argv.slice( 2 );
	const options = {
		repo: process.env.GITHUB_REPOSITORY || 'Automattic/cortext',
		milestone: '',
		version: '',
		strict: false,
		full: false,
		since: '',
		until: 'HEAD',
	};

	for ( let i = 0; i < args.length; i++ ) {
		const arg = args[ i ];
		const next = args[ i + 1 ];
		if ( arg === '--repo' && next ) {
			options.repo = next;
			i++;
			continue;
		}
		if ( arg === '--milestone' && next ) {
			options.milestone = next;
			i++;
			continue;
		}
		if ( arg === '--version' && next ) {
			options.version = next;
			i++;
			continue;
		}
		if ( arg === '--since' && next ) {
			options.since = next;
			i++;
			continue;
		}
		if ( arg === '--until' && next ) {
			options.until = next;
			i++;
			continue;
		}
		if ( arg === '--strict' ) {
			options.strict = true;
			continue;
		}
		if ( arg === '--full' ) {
			options.full = true;
			continue;
		}
		throw new Error( `Unknown or incomplete argument: ${ arg }` );
	}

	if ( ! options.milestone ) {
		throw new Error( 'Missing required --milestone value.' );
	}

	return options;
}

function run( command, args ) {
	const result = spawnSync( command, args, {
		encoding: 'utf8',
		maxBuffer: 1024 * 1024 * 16,
		stdio: [ 'ignore', 'pipe', 'pipe' ],
	} );

	if ( result.error ) {
		throw result.error;
	}
	if ( result.status !== 0 ) {
		throw new Error(
			result.stderr.trim() || `${ command } ${ args.join( ' ' ) } failed.`
		);
	}

	return result.stdout;
}

function ghJson( args ) {
	return JSON.parse( run( 'gh', args ) || '[]' );
}

function normalizeTitle( title ) {
	const normalized = title
		.replace(
			/^(feat|feature|fix|bugfix|perf|refactor|docs|test|build|ci|chore|style|revert|internal)(\([^)]+\))?!?:\s*/i,
			''
		)
		.trim();
	return normalized
		? normalized[ 0 ].toUpperCase() + normalized.slice( 1 )
		: title;
}

function sentence( text ) {
	return /[.!?]$/.test( text ) ? text : `${ text }.`;
}

function getLabelNames( pr ) {
	return pr.labels.map( ( label ) => label.name ).filter( Boolean );
}

function isBotPullRequest( pr ) {
	const login = pr.user?.login || '';
	const type = pr.user?.type || '';
	return (
		type.toLowerCase() === 'bot' ||
		login.endsWith( '[bot]' ) ||
		login.startsWith( 'app/' )
	);
}

function getTypeClassification( pr ) {
	const labelNames = getLabelNames( pr );
	const explicitTypeLabels = labelNames.filter( ( name ) =>
		name.toLowerCase().startsWith( 'type:' )
	);
	const supportedTypeLabels = explicitTypeLabels
		.map( ( name ) => name.toLowerCase() )
		.filter( ( name ) => TYPE_LABELS.has( name ) );
	const typeLabels = [ ...new Set( supportedTypeLabels ) ];

	return {
		typeLabels,
		foundTypeLabels: explicitTypeLabels,
		hasUnsupportedTypeLabels:
			explicitTypeLabels.length !== supportedTypeLabels.length,
	};
}

function describeTypeLabels( foundTypeLabels ) {
	return foundTypeLabels.length ? foundTypeLabels.join( ', ' ) : 'none';
}

function typeClassificationError( pr, foundTypeLabels ) {
	const found = describeTypeLabels( foundTypeLabels );
	return `#${ pr.number } needs exactly one type:* label; found ${ found }.`;
}

function hasValidTypeClassification( classification ) {
	return (
		classification.typeLabels.length === 1 &&
		! classification.hasUnsupportedTypeLabels
	);
}

function getArea( pr ) {
	const areaLabels = getLabelNames( pr ).filter( ( name ) =>
		name.toLowerCase().startsWith( 'area:' )
	);
	const supportedAreaLabels = areaLabels.filter( ( name ) =>
		AREA_LABELS.has( name.toLowerCase() )
	);

	if ( areaLabels.length !== 1 || supportedAreaLabels.length !== 1 ) {
		return OTHER_AREA;
	}

	return AREA_LABELS.get( supportedAreaLabels[ 0 ].toLowerCase() );
}

function getIncludedTypeLabels( options ) {
	if ( options.full ) {
		return new Set( TYPE_LABELS.keys() );
	}
	return PUBLIC_TYPE_LABELS;
}

function getTypeOrder( includedTypeLabels ) {
	return TYPE_ORDER.filter( ( section ) =>
		Array.from( includedTypeLabels ).some(
			( typeLabel ) => TYPE_LABELS.get( typeLabel ) === section
		)
	);
}

function getAreaGroups() {
	return new Map( AREA_ORDER.map( ( area ) => [ area, [] ] ) );
}

function formatPr( pr ) {
	const title = sentence( normalizeTitle( pr.title ) );
	return `- ${ title } ([#${ pr.number }](${ pr.html_url || pr.url }))`;
}

export function buildReleaseNotes( pullRequests, options ) {
	const errors = [];
	const includedTypeLabels = getIncludedTypeLabels( options );
	const typeOrder = getTypeOrder( includedTypeLabels );
	const grouped = new Map(
		typeOrder.map( ( type ) => [ type, getAreaGroups() ] )
	);
	const includedPullRequests = [];

	for ( const pr of pullRequests ) {
		const classification = getTypeClassification( pr );
		if ( ! hasValidTypeClassification( classification ) ) {
			errors.push(
				typeClassificationError( pr, classification.foundTypeLabels )
			);
			continue;
		}

		const typeLabel = classification.typeLabels[ 0 ].toLowerCase();
		if ( ! includedTypeLabels.has( typeLabel ) ) {
			continue;
		}

		const section = TYPE_LABELS.get( typeLabel );
		const area = getArea( pr );
		grouped.get( section ).get( area ).push( pr );
		includedPullRequests.push( pr );
	}

	if ( errors.length && options.strict ) {
		throw new Error(
			`Release note classification failed:\n${ errors.join( '\n' ) }`
		);
	}

	const title = options.version
		? `# Cortext ${ options.version }`
		: `# ${ options.milestone }`;
	let notes = `${ title }\n\n`;

	if ( ! pullRequests.length ) {
		notes += 'No pull requests were found for this milestone.\n';
	} else if ( ! includedPullRequests.length ) {
		notes += options.full
			? 'No release note entries were found for this milestone.\n'
			: 'No public changelog entries were found for this milestone.\n';
	} else {
		for ( const section of typeOrder ) {
			const areaGroups = grouped.get( section );
			const hasPrs = Array.from( areaGroups.values() ).some(
				( prs ) => prs.length
			);
			if ( ! hasPrs ) {
				continue;
			}
			notes += `## ${ section }\n\n`;
			for ( const area of AREA_ORDER ) {
				const prs = areaGroups.get( area );
				if ( ! prs.length ) {
					continue;
				}
				notes += `### ${ area }\n\n`;
				notes += `${ prs.map( formatPr ).join( '\n' ) }\n\n`;
			}
		}
	}

	const contributors = [
		...new Set(
			includedPullRequests
				.filter( ( pr ) => ! isBotPullRequest( pr ) )
				.map( ( pr ) => pr.user?.login )
				.filter( Boolean )
		),
	].sort( ( a, b ) => a.localeCompare( b ) );

	if ( contributors.length ) {
		notes += '## Contributors\n\n';
		notes += contributors.map( ( login ) => `@${ login }` ).join( ' ' );
		notes += '\n\n';
	}

	if ( errors.length ) {
		notes += '## Release note warnings\n\n';
		notes += errors.map( ( error ) => `- ${ error }` ).join( '\n' );
		notes += '\n';
	}

	return notes;
}

export function parsePullRequestNumber( subject ) {
	const match = subject.match( /\(#(\d+)\)$/ );
	return match ? Number( match[ 1 ] ) : null;
}

// A stacked PR merged into its parent's branch ships inside the parent's
// squash commit, so main has no commit that names it.
export function findAbsorbedPullRequestNumbers(
	rangeNumbers,
	mergedPullRequests
) {
	const found = new Set( rangeNumbers );
	let parents = mergedPullRequests.filter( ( pr ) => found.has( pr.number ) );

	while ( parents.length ) {
		const children = mergedPullRequests.filter(
			( child ) =>
				! found.has( child.number ) &&
				parents.some(
					( parent ) =>
						child.baseRefName === parent.headRefName &&
						child.mergedAt <= parent.mergedAt
				)
		);
		children.forEach( ( child ) => found.add( child.number ) );
		parents = children;
	}

	return [ ...found ].filter(
		( number ) => ! rangeNumbers.includes( number )
	);
}

function parseVersion( title ) {
	const match = title?.match( /^(\d+)\.(\d+)\.(\d+)$/ );
	return match ? match.slice( 1 ).map( Number ) : null;
}

function isLaterVersion( title, than ) {
	const version = parseVersion( title );
	const other = parseVersion( than );
	if ( ! version || ! other ) {
		return false;
	}
	const index = version.findIndex( ( part, i ) => part !== other[ i ] );
	return index !== -1 && version[ index ] > other[ index ];
}

export function findMissingMilestonePullRequests( pullRequests, milestone ) {
	// A patch release cut from main carries PRs already planned for the next
	// release; their notes stay with that milestone.
	const isPatch = parseVersion( milestone )?.[ 2 ] > 0;

	return pullRequests
		.filter(
			( pr ) =>
				! getLabelNames( pr ).includes( 'release: skip' ) &&
				! isBotPullRequest( pr ) &&
				pr.milestone?.title !== milestone &&
				! (
					isPatch && isLaterVersion( pr.milestone?.title, milestone )
				)
		)
		.sort( ( a, b ) => a.number - b.number );
}

export function formatMissingMilestoneError( pullRequests, options ) {
	const lines = pullRequests.map( ( pr ) => {
		const milestone = pr.milestone
			? `milestone ${ pr.milestone.title }`
			: 'no milestone';
		return `- #${ pr.number } ${ pr.title } (@${ pr.user?.login }, ${ milestone })`;
	} );

	return [
		`Pull requests merged since ${ options.since } are missing the ${ options.milestone } milestone:`,
		...lines,
		'',
		`Add the ${ options.milestone } milestone or the "release: skip" label to each, then run Prepare release again.`,
	].join( '\n' );
}

function getRangePullRequestNumbers( owner, repoName, options ) {
	const commits = run( 'git', [
		'log',
		'--first-parent',
		'--format=%H%x09%s',
		`${ options.since }..${ options.until }`,
	] )
		.split( '\n' )
		.filter( Boolean )
		.map( ( line ) => line.split( '\t' ) );

	const numbers = new Set();
	for ( const [ sha, subject ] of commits ) {
		const number = parsePullRequestNumber( subject );
		if ( number ) {
			numbers.add( number );
			continue;
		}
		ghJson( [
			'api',
			`repos/${ owner }/${ repoName }/commits/${ sha }/pulls`,
		] )
			.filter( ( pr ) => pr.merged_at )
			.forEach( ( pr ) => numbers.add( pr.number ) );
	}

	const listMerged = ( search ) =>
		ghJson( [
			'pr',
			'list',
			'--repo',
			`${ owner }/${ repoName }`,
			'--state',
			'merged',
			'--search',
			search,
			'--limit',
			'1000',
			'--json',
			'number,baseRefName,headRefName,mergedAt',
		] );
	const since = run( 'git', [
		'log',
		'-1',
		'--format=%cI',
		options.since,
	] ).trim();
	// The PRs in range only need their branches, and they all merged after the
	// previous tag. A stacked PR may have merged into its parent's branch
	// before that, so those are listed without a date.
	const mergedPullRequests = [
		...listMerged( `merged:>=${ since }` ),
		...listMerged( '-base:main' ),
	];
	const rangeNumbers = [ ...numbers ];

	return [
		...rangeNumbers,
		...findAbsorbedPullRequestNumbers( rangeNumbers, mergedPullRequests ),
	];
}

function checkReleaseMilestone( owner, repoName, options, pullRequests ) {
	const inMilestone = new Set( pullRequests.map( ( pr ) => pr.number ) );
	const outside = getRangePullRequestNumbers( owner, repoName, options )
		.filter( ( number ) => ! inMilestone.has( number ) )
		.map( ( number ) =>
			ghJson( [
				'api',
				`repos/${ owner }/${ repoName }/issues/${ number }`,
			] )
		)
		// A subject can end in an issue number rather than a PR's.
		.filter( ( item ) => item.pull_request?.merged_at );
	const missing = findMissingMilestonePullRequests(
		outside,
		options.milestone
	);

	if ( missing.length ) {
		throw new Error( formatMissingMilestoneError( missing, options ) );
	}
}

async function main() {
	const options = parseArgs();
	const [ owner, repoName ] = options.repo.split( '/' );
	if ( ! owner || ! repoName ) {
		throw new Error( `Invalid --repo value: ${ options.repo }` );
	}

	const milestones = ghJson( [
		'api',
		`repos/${ owner }/${ repoName }/milestones`,
		'--method',
		'GET',
		'--paginate',
		'-f',
		'state=all',
	] );

	const milestone = milestones.find(
		( item ) => item.title === options.milestone
	);
	if ( ! milestone ) {
		throw new Error(
			`Cannot find milestone "${ options.milestone }" in ${ options.repo }.`
		);
	}

	const items = ghJson( [
		'api',
		`repos/${ owner }/${ repoName }/issues`,
		'--method',
		'GET',
		'--paginate',
		'-f',
		'state=closed',
		'-f',
		`milestone=${ milestone.number }`,
	] );

	const pullRequests = items
		.filter( ( item ) => item.pull_request?.merged_at )
		.sort( ( a, b ) => a.number - b.number );

	if ( options.since ) {
		checkReleaseMilestone( owner, repoName, options, pullRequests );
	}

	process.stdout.write( buildReleaseNotes( pullRequests, options ) );
}

if (
	process.argv[ 1 ] &&
	resolve( process.argv[ 1 ] ) === fileURLToPath( import.meta.url )
) {
	main().catch( ( error ) => {
		console.error( error.message );
		process.exit( 1 );
	} );
}
