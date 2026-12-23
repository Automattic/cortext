/**
 * Checks the connection for AI tools against the real snapshot: the MCP
 * Adapter it includes, and the PHP that ships with the app.
 *
 * Requires `apps/desktop/snapshot.zip`, like the launch test.
 */
const { test, expect } = require( '@playwright/test' );
const { execFileSync, spawn } = require( 'node:child_process' );
const {
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} = require( 'node:fs' );
const os = require( 'node:os' );
const path = require( 'node:path' );
const readline = require( 'node:readline' );
const { phpExecutable } = require( '../lib/runtime' );
const { ensureSiteFromSnapshot } = require( '../lib/site-refresh' );

const APP_PATH = path.resolve( __dirname, '..' );

let siteRoot;
let ids;
const relays = [];

test.beforeAll( async () => {
	siteRoot = mkdtempSync( path.join( os.tmpdir(), 'cortext-desktop-mcp-' ) );
	await ensureSiteFromSnapshot( {
		snapshotZip: path.join( APP_PATH, 'snapshot.zip' ),
		siteRoot,
		version: '0.0.0',
	} );
	ids = JSON.parse(
		execFileSync(
			phpExecutable( APP_PATH ),
			[
				path.join( __dirname, 'fixtures/hidden-documents.php' ),
				siteRoot,
			],
			{ encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }
		)
	);
	turn( true );
} );

test.afterAll( () => {
	relays.forEach( ( relay ) => relay.kill() );
	rmSync( siteRoot, { recursive: true, force: true, maxRetries: 3 } );
} );

// Does the same as the switch in Settings.
const turn = ( on ) =>
	execFileSync( phpExecutable( APP_PATH ), [
		'-r',
		`require $argv[1]; ( new Cortext_AI_Ledger( $argv[2] ) )->turn( '1' === $argv[3] );`,
		path.join( APP_PATH, 'runtime/mcp/ledger.php' ),
		siteRoot,
		on ? '1' : '0',
	] );

// Connects like an AI tool does, with the person's answer already given.
async function connect( name, access = {} ) {
	const relay = spawn(
		phpExecutable( APP_PATH ),
		[ path.join( APP_PATH, 'runtime/mcp/relay.php' ), siteRoot ],
		{ stdio: [ 'pipe', 'pipe', 'ignore' ] }
	);
	relays.push( relay );
	const answers = readline
		.createInterface( { input: relay.stdout } )
		[ Symbol.asyncIterator ]();
	let id = 0;
	const ask = async ( method, params = {} ) => {
		id += 1;
		relay.stdin.write(
			JSON.stringify( { jsonrpc: '2.0', id, method, params } ) + '\n'
		);
		return JSON.parse( ( await answers.next() ).value );
	};
	const introduction = await ask( 'initialize', {
		protocolVersion: '2025-11-25',
		capabilities: {},
		clientInfo: { name, version: '1' },
	} );
	const file = path.join( siteRoot, '.ai-tools/state.json' );
	const state = JSON.parse( readFileSync( file, 'utf8' ) );
	Object.values( state.connections )
		.filter( ( { client } ) => client === name )
		.forEach( ( connection ) =>
			Object.assign( connection, { state: 'allowed', ...access } )
		);
	writeFileSync( file, JSON.stringify( state ) );
	return {
		ask,
		introduction,
		read: async ( tool, args = {} ) => {
			const { result } = await ask( 'tools/call', {
				name: `cortext-${ tool }`,
				arguments: args,
			} );
			const { text } = result.content[ 0 ];
			return result.isError ? { error: text } : JSON.parse( text );
		},
	};
}

const storedFormulas = () =>
	execFileSync(
		phpExecutable( APP_PATH ),
		[
			'-r',
			`putenv( 'CORTEXT_DESKTOP_RUNTIME_ORIGIN=http://127.0.0.1:1' ); require $argv[1] . '/wordpress/wp-load.php'; fwrite( STDOUT, wp_json_encode( array( get_post_meta( ${ ids.plan }, 'field-${ ids.double }', true ), get_post_meta( ${ ids.plan }, 'field-${ ids.days }', true ) ) ) );`,
			siteRoot,
		],
		{ encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'ignore' ] }
	);

test( 'an AI tool can use the site with Cortext closed', async () => {
	const tool = await connect( 'reader' );
	expect( tool.introduction.result.capabilities ).toHaveProperty( 'tools' );

	const { result } = await tool.ask( 'tools/list' );
	expect( result.tools.map( ( { name } ) => name ) ).toEqual( [
		'cortext-documents-query',
		'cortext-document-get',
		'cortext-collections-query',
		'cortext-collection-documents-query',
	] );

	// Abilities need a user, and this one answers with the local admin.
	const { items } = await tool.read( 'documents-query' );
	expect( items.length ).toBeGreaterThan( 0 );

	// The abilities that make changes can't be called by name either.
	const refused = await tool.ask( 'tools/call', {
		name: 'cortext-document-create',
		arguments: { title: 'From an AI tool' },
	} );
	expect( refused.error.message ).toContain( 'Tool not found' );
} );

test( 'nothing reads before it is turned on, or after it is turned off', async () => {
	const tool = await connect( 'switched' );
	for ( const on of [ false, true, false ] ) {
		turn( on );
		const answer = await tool.read( 'documents-query' );
		if ( on ) {
			expect( answer.items.length ).toBeGreaterThan( 0 );
		} else {
			expect( answer.error ).toContain( 'is turned off' );
		}
	}
	turn( true );
} );

test( 'nothing gives away a hidden document', async () => {
	const tool = await connect( 'hidden' );
	const property = ( { properties }, key ) =>
		properties.find( ( item ) => item.key === `field-${ key }` );

	expect(
		await tool.read( 'document-get', { id: ids.marta } )
	).toHaveProperty( 'error' );
	// A copy of a hidden document stays hidden.
	expect( ids.copy ).toBeGreaterThan( 0 );
	expect(
		await tool.read( 'document-get', { id: ids.copy } )
	).toHaveProperty( 'error' );

	// Neither is a sub-item of a hidden document.
	expect(
		await tool.read( 'document-get', { id: ids.omar } )
	).toHaveProperty( 'error' );

	const team = await tool.read( 'collection-documents-query', {
		collection: ids.team,
	} );
	expect( team.items.map( ( { id } ) => id ) ).toEqual( [ ids.ana ] );
	expect( team.pagination.total ).toBe( 1 );
	// The name of a hidden collection isn't on the properties that link to it.
	const ana = await tool.read( 'document-get', { id: ids.ana } );
	expect( property( ana, ids.back ) ).toBeDefined();
	expect( JSON.stringify( [ team, ana ] ) ).not.toMatch( /secret/i );

	// Through a relation, the rollups over it and the formulas over those.
	const plan = await tool.read( 'document-get', { id: ids.plan } );
	expect( JSON.stringify( plan ) ).not.toMatch( /secret/i );
	expect( property( plan, ids.fields.people ).value ).toHaveLength( 1 );
	expect( property( plan, ids.fields.cost ).value ).toBe( 100 );
	expect( Number( property( plan, ids.double ).value ) ).toBe( 200 );
	expect( Number( property( plan, ids.triple ).value ) ).toBe( 300 );
	expect( Number( property( plan, ids.days ).value ) ).toBe( 2 );

	const plans = await tool.read( 'collection-documents-query', {
		collection: ids.plans,
	} );
	expect( plans.items ).toHaveLength( 1 );
	expect( JSON.stringify( plans ) ).not.toMatch(
		/secret|90100|180200|270300/i
	);

	// Filters can't be used to guess a value either.
	const richer = await tool.read( 'collection-documents-query', {
		collection: ids.plans,
		filters: [
			{
				field: `field-${ ids.double }`,
				operator: 'greaterThan',
				value: 1000,
			},
		],
	} );
	expect( richer.items ).toHaveLength( 0 );
	const daysFilter = await tool.read( 'collection-documents-query', {
		collection: ids.plans,
		filters: [
			{ field: `field-${ ids.days }`, operator: 'greaterThan', value: 1 },
		],
	} );
	expect( daysFilter.items ).toHaveLength( 1 );
	for ( const link of [ ids.link, ids.app ] ) {
		const linkFilter = await tool.read( 'collection-documents-query', {
			collection: ids.plans,
			filters: [
				{
					field: `field-${ link }`,
					operator: 'contains',
					value: 'secret',
				},
			],
		} );
		expect( linkFilter.items ).toHaveLength( 0 );
	}

	// In the mentions of other documents.
	const handbook = await tool.read( 'document-get', { id: ids.handbook } );
	expect( handbook.content.text ).toContain( 'Ana' );
	expect( handbook.content.text ).not.toMatch( /secret/i );
	expect( handbook.content.text ).not.toContain( String( ids.board ) );
	const every = await tool.read( 'collections-query', {
		fields: [ 'id', 'title', 'properties' ],
	} );
	expect( JSON.stringify( every ) ).not.toMatch( /secret/i );
	const search = await tool.read( 'documents-query', { search: 'Secret' } );
	expect( search.items ).toHaveLength( 0 );
	const found = await tool.read( 'documents-query', { search: 'Handbook' } );
	expect( JSON.stringify( found ) ).not.toMatch( /secret/i );
	const hiring = await tool.read( 'documents-query', { search: 'Hiring' } );
	expect( hiring.items ).toHaveLength( 1 );
	expect( JSON.stringify( hiring ) ).not.toMatch( /Secret|90100/ );

	// What the tool sees never replaces what the app has saved.
	expect( JSON.parse( storedFormulas() ).map( Number ) ).toEqual( [
		180200, 2,
	] );
} );

test( 'nothing the app can ask for gives it away either', () => {
	const answers = JSON.parse(
		execFileSync(
			phpExecutable( APP_PATH ),
			[
				path.join( __dirname, 'fixtures/every-request.php' ),
				siteRoot,
				JSON.stringify( {
					documents: [
						ids.team,
						ids.plans,
						ids.plan,
						ids.ana,
						ids.marta,
						ids.omar,
						ids.board,
						ids.handbook,
					],
					collection: ids.team,
					day: ids.day,
				} ),
			],
			{
				encoding: 'utf8',
				maxBuffer: 64 * 1024 * 1024,
				stdio: [ 'ignore', 'pipe', 'ignore' ],
			}
		)
	);
	const about = ( text ) =>
		Object.entries( answers )
			.filter( ( [ , answer ] ) => text.test( JSON.stringify( answer ) ) )
			.map( ( [ request ] ) => request );

	// The graph, the calendar and the linked documents did answer.
	const answered = about( /"Ana"/ ).join( '\n' );
	expect( answered ).toContain( `/graph {"center":${ ids.plan }` );
	expect( answered ).toContain( `"field":"field-${ ids.day }"` );
	expect( answered ).toContain( `/graph/${ ids.plan }/related` );
	expect( about( /secret|90000|90100|180200|270300/i ) ).toEqual( [] );
} );

test( 'a tool only reaches the documents chosen for it', async () => {
	const tool = await connect( 'chosen', { roots: [ ids.plan ] } );
	const { items } = await tool.read( 'documents-query' );
	expect( items.map( ( { id } ) => id ) ).toEqual( [ ids.plan ] );
	expect(
		await tool.read( 'document-get', { id: ids.handbook } )
	).toHaveProperty( 'error' );
	// Its collection stays for its properties, without a name.
	const collections = await tool.read( 'collections-query' );
	expect( collections.items.map( ( { title } ) => title ) ).toEqual( [
		'(untitled)',
	] );
	expect(
		await tool.read( 'document-get', { id: ids.template } )
	).toHaveProperty( 'error' );

	// It keeps its properties, without naming the rest of the workspace.
	const plan = await tool.read( 'document-get', { id: ids.plan } );
	expect(
		plan.properties.find( ( { key } ) => key === `field-${ ids.days }` )
			.value
	).toBeTruthy();
	expect( JSON.stringify( [ plan, collections ] ) ).not.toMatch(
		/Fixture|Ana|Secret|🏥/
	);
} );

test( 'a tool with no chosen documents left reads nothing', async () => {
	const tool = await connect( 'nothing', { roots: [] } );
	expect( ( await tool.read( 'documents-query' ) ).items ).toEqual( [] );
	expect( ( await tool.read( 'collections-query' ) ).items ).toEqual( [] );
	expect(
		await tool.read( 'document-get', { id: ids.plan } )
	).toHaveProperty( 'error' );
} );

test( 'several tools read at once, each with its own reach', async () => {
	const tools = await Promise.all(
		[
			[ 'one' ],
			[ 'two', { roots: [ ids.plan ] } ],
			[ 'three', { roots: [] } ],
		].map( ( args ) => connect( ...args ) )
	);
	const answers = await Promise.all(
		tools.flatMap( ( tool ) =>
			Array.from( { length: 3 }, () => tool.read( 'documents-query' ) )
		)
	);
	const totals = answers.map( ( { pagination } ) => pagination.total );
	expect( totals[ 0 ] ).toBeGreaterThan( 1 );
	expect( totals ).toEqual( [
		...Array( 3 ).fill( totals[ 0 ] ),
		1,
		1,
		1,
		0,
		0,
		0,
	] );
} );
