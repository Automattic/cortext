import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const PHP = process.env.CORTEXT_PHP_BIN || 'php';
const SCRIPT = fileURLToPath(
	new URL( '../runtime/update-statistics.php', import.meta.url )
);

// Stands in for WordPress: the script only needs the database driver and the
// name of one table.
const WP_LOAD = `<?php
$GLOBALS['wpdb'] = new class() {
	public $term_taxonomy = 'wp_term_taxonomy';

	public function get_driver() {
		return new class() {
			private $pdo;

			public function __construct() {
				$this->pdo = new PDO( 'sqlite:' . __DIR__ . '/test.sqlite' );
			}

			public function execute_sqlite_query( $sql ) {
				return $this->pdo->query( $sql );
			}
		};
	}
};
`;

// 60 small collections, then 3000 mentioned pages, then one big collection.
const SEED = `
$d = new PDO( 'sqlite:test.sqlite' );
$d->exec( 'CREATE TABLE wp_terms (term_id INTEGER PRIMARY KEY, name TEXT);
	CREATE INDEX name ON wp_terms (name);
	CREATE TABLE wp_term_taxonomy (term_taxonomy_id INTEGER PRIMARY KEY, term_id INTEGER, taxonomy TEXT);
	CREATE UNIQUE INDEX term_id_taxonomy ON wp_term_taxonomy (term_id, taxonomy);
	CREATE INDEX taxonomy ON wp_term_taxonomy (taxonomy);
	CREATE TABLE wp_term_relationships (object_id INTEGER, term_taxonomy_id INTEGER, term_order INTEGER, PRIMARY KEY (object_id, term_taxonomy_id));
	CREATE INDEX term_taxonomy_id ON wp_term_relationships (term_taxonomy_id);
	BEGIN' );
$object = 0;
for ( $term = 1; $term <= 3061; $term++ ) {
	$taxonomy = $term <= 60 || 3061 === $term ? 'crtxt_trait' : 'crtxt_mention';
	$d->exec( "INSERT INTO wp_terms VALUES ($term, 'term $term')" );
	$d->exec( "INSERT INTO wp_term_taxonomy VALUES ($term, $term, '$taxonomy')" );
	$documents = 3061 === $term ? 6000 : ( $term <= 60 ? 30 : 2 );
	for ( $i = 0; $i < $documents; $i++ ) {
		$d->exec( 'INSERT INTO wp_term_relationships VALUES (' . ++$object . ", $term, 0)" );
	}
}
$d->exec( 'COMMIT' );
`;

// The terms of many documents, as WordPress asks for them.
const PLAN = `
$d = new PDO( 'sqlite:test.sqlite' );
$ids = implode( ',', range( 1, 5000 ) );
echo implode( "\\n", $d->query( "EXPLAIN QUERY PLAN SELECT DISTINCT t.term_id, tr.object_id
	FROM wp_terms AS t
	INNER JOIN wp_term_taxonomy AS tt ON t.term_id = tt.term_id
	INNER JOIN wp_term_relationships AS tr ON tr.term_taxonomy_id = tt.term_taxonomy_id
	WHERE tt.taxonomy IN ('crtxt_trait', 'crtxt_mention') AND tr.object_id IN ($ids)
	ORDER BY t.name ASC" )->fetchAll( PDO::FETCH_COLUMN, 3 ) );
`;

test( 'the statistics suit a workspace whose big collection came last', ( t ) => {
	const cwd = fs.mkdtempSync(
		path.join( os.tmpdir(), 'cortext-statistics-' )
	);
	t.after( () => fs.rmSync( cwd, { recursive: true, force: true } ) );
	fs.writeFileSync( path.join( cwd, 'wp-load.php' ), WP_LOAD );
	const php = ( ...args ) =>
		execFileSync( PHP, args, { cwd, encoding: 'utf8' } );

	php( '-r', SEED );
	php( SCRIPT );

	// Starting from the documents reads only theirs. Starting from the
	// taxonomy tries every term against every document.
	assert.match( php( '-r', PLAN ), /^SEARCH tr / );
} );
