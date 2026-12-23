<?php
/**
 * Opens the site like a message from an AI tool does, and makes every request
 * that reads, about each document given. Tools can't make these requests, but
 * the abilities they use share the code behind them. Prints what the ones that
 * worked answered, as JSON.
 *
 * Usage: php every-request.php /path/to/site 'JSON with the documents, the collection and its date'
 *
 * @package Cortext
 */

ini_set( 'memory_limit', '512M' );
define( 'CORTEXT_DESKTOP_MCP', true );
define( 'CORTEXT_DESKTOP_MCP_ROOTS', null );
putenv( 'CORTEXT_DESKTOP_RUNTIME_ORIGIN=http://127.0.0.1:1' );
require $argv[1] . '/wordpress/wp-load.php';

$requests_about  = json_decode( $argv[2], true );
$requests_admins = get_users( array( 'role' => 'administrator' ) );
wp_set_current_user( $requests_admins[0]->ID );

$requests_answers = array();
$requests_get     = static function ( string $route, array $params = array() ) use ( &$requests_answers ): void {
	$request = new WP_REST_Request( 'GET', $route );
	$request->set_query_params( $params );
	$response = rest_do_request( $request );
	if ( ! $response->is_error() ) {
		$requests_answers[ $route . ( $params ? ' ' . wp_json_encode( $params ) : '' ) ] = rest_get_server()->response_to_data( $response, true );
	}
};

foreach ( rest_get_server()->get_routes() as $requests_route => $requests_handlers ) {
	$requests_reads = array_filter( $requests_handlers, static fn( array $handler ): bool => isset( $handler['methods']['GET'] ) );
	if ( ! preg_match( '#^/(cortext/v1/|wp/v2/(search|crtxt|cortext))#', $requests_route ) || ! $requests_reads ) {
		continue;
	}
	if ( ! str_contains( $requests_route, '(?P<' ) ) {
		$requests_get( $requests_route );
		$requests_get( $requests_route, array( 'search' => 'Secret' ) );
		continue;
	}
	foreach ( $requests_about['documents'] as $requests_id ) {
		$requests_get( preg_replace( '/\(\?P<\w+>(?:[^()]|\([^()]*\))*\)/', (string) $requests_id, $requests_route ) );
	}
}

// A table, and the graph around a document.
foreach ( $requests_about['documents'] as $requests_id ) {
	$requests_get( '/cortext/v1/rows', array( 'trait' => $requests_id ) );
	$requests_get(
		'/cortext/v1/graph',
		array(
			'center' => $requests_id,
			'depth'  => 2,
		)
	);
}
// A calendar: every document, by its date.
$requests_get(
	'/cortext/v1/rows',
	array(
		'trait'    => $requests_about['collection'],
		'per_page' => 100,
		'sort'     => array(
			'field'     => "field-{$requests_about['day']}",
			'direction' => 'asc',
		),
		'filters'  => array(
			array(
				'field'    => "field-{$requests_about['day']}",
				'operator' => 'before',
				'value'    => '2027-01-01',
			),
		),
	)
);

fwrite( STDOUT, wp_json_encode( $requests_answers ) );
