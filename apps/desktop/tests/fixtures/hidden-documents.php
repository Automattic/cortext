<?php
/**
 * Adds documents to a desktop site for the tests of what AI tools can reach:
 * a person hidden from them, and everything that could give that person away.
 * Prints the IDs as JSON.
 *
 * Usage: php hidden-documents.php /path/to/site
 *
 * @package Cortext
 */

putenv( 'CORTEXT_DESKTOP_RUNTIME_ORIGIN=http://127.0.0.1:1' );
require $argv[1] . '/wordpress/wp-load.php';

use Cortext\Relations;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;

$fixture_admins = get_users( array( 'role' => 'administrator' ) );
wp_set_current_user( $fixture_admins[0]->ID );

$fixture_add = static function ( string $title, array $post = array(), int $collection = 0 ): int {
	$id = wp_insert_post(
		wp_slash(
			$post + array(
				'post_type'   => 'crtxt_document',
				'post_status' => 'private',
				'post_title'  => $title,
			)
		)
	);
	if ( $collection > 0 ) {
		wp_set_object_terms( $id, array( TraitTaxonomy::term_id_for_trait( $collection ) ), TraitTaxonomy::TAXONOMY );
	}
	return $id;
};

$fixture_field = static function ( int $collection, array $params ): int {
	$request = new WP_REST_Request( 'POST', "/cortext/v1/collections/{$collection}/fields" );
	$request->set_body_params( $params );
	$response = rest_do_request( $request );
	if ( $response->is_error() ) {
		fwrite( STDERR, $response->as_error()->get_error_message() . "\n" );
		exit( 1 );
	}
	return (int) $response->get_data()['id'];
};

$fixture_team  = $fixture_add( 'Fixture team' );
$fixture_pay   = $fixture_field(
	$fixture_team,
	array(
		'title' => 'Pay',
		'type'  => 'number',
	)
);
$fixture_ana   = $fixture_add( 'Ana', array(), $fixture_team );
$fixture_marta = $fixture_add( 'Marta Secret', array( 'post_content' => '<!-- wp:paragraph --><p>Leaves in March</p><!-- /wp:paragraph -->' ), $fixture_team );
$fixture_nia   = $fixture_add( 'Nia Secret', array( 'post_status' => 'publish' ), $fixture_team );
update_post_meta( $fixture_ana, Relations::meta_key( $fixture_pay ), '100' );
update_post_meta( $fixture_marta, Relations::meta_key( $fixture_pay ), '90000' );

$fixture_day = $fixture_field(
	$fixture_team,
	array(
		'title' => 'Day',
		'type'  => 'date',
	)
);
foreach ( array( $fixture_ana, $fixture_marta ) as $fixture_person ) {
	update_post_meta( $fixture_person, Relations::meta_key( $fixture_day ), '2026-12-24' );
}
// Under Marta, so it's hidden without being marked itself.
$fixture_request = new WP_REST_Request( 'PUT', "/cortext/v1/collections/{$fixture_team}/sub-items" );
$fixture_request->set_body_params( array( 'enabled' => true ) );
rest_do_request( $fixture_request );
$fixture_omar = $fixture_add( 'Omar Secret', array(), $fixture_team );
Relations::sync_relation_value( $fixture_omar, SubItems::parent_field_id( $fixture_team ), array( $fixture_marta ) );

$fixture_plans  = $fixture_add( 'Fixture plans' );
$fixture_people = $fixture_field(
	$fixture_plans,
	array(
		'title'                 => 'People',
		'type'                  => 'relation',
		'related_collection_id' => $fixture_team,
	)
);
$fixture_names  = $fixture_field(
	$fixture_plans,
	array(
		'title'                    => 'Names',
		'type'                     => 'rollup',
		'rollup_relation_field_id' => $fixture_people,
		'rollup_target_field_id'   => 'title',
		'rollup_aggregator'        => 'show_original',
	)
);
$fixture_cost   = $fixture_field(
	$fixture_plans,
	array(
		'title'                    => 'Cost',
		'type'                     => 'rollup',
		'rollup_relation_field_id' => $fixture_people,
		'rollup_target_field_id'   => $fixture_pay,
		'rollup_aggregator'        => 'sum',
	)
);
$fixture_double = $fixture_field(
	$fixture_plans,
	array(
		'title'      => 'Double',
		'type'       => 'formula',
		'expression' => 'prop("Cost") * 2',
	)
);
$fixture_triple = $fixture_field(
	$fixture_plans,
	array(
		'title'      => 'Triple',
		'type'       => 'formula',
		'expression' => 'prop("Double") * 1.5',
	)
);
$fixture_hours  = $fixture_field(
	$fixture_plans,
	array(
		'title' => 'Hours',
		'type'  => 'number',
	)
);
$fixture_days   = $fixture_field(
	$fixture_plans,
	array(
		'title'      => 'Days',
		'type'       => 'formula',
		'expression' => 'prop("Hours") / 8',
	)
);
$fixture_plan   = $fixture_add( 'Hiring', array(), $fixture_plans );
update_post_meta( $fixture_plan, Relations::meta_key( $fixture_hours ), '16' );
Relations::sync_relation_value( $fixture_plan, $fixture_people, array( $fixture_ana, $fixture_marta ) );
\Cortext\Formula\Materializer::recompute_collection( $fixture_plans );

// Text keeps the values it shows as they were when it was written.
wp_update_post(
	wp_slash(
		array(
			'ID'           => $fixture_plan,
			'post_content' => sprintf( '<!-- wp:paragraph --><p>With <span class="cortext-property" data-crtxt-property="%d"><span class="cortext-property__relation">Ana</span> <span class="cortext-property__relation">Marta Secret</span></span> for <span class="cortext-property" data-crtxt-property="%d">90100</span></p><!-- /wp:paragraph -->', $fixture_people, $fixture_cost ),
		)
	)
);

$fixture_board = $fixture_add( 'Secret board' );
$fixture_field(
	$fixture_board,
	array(
		'title' => 'Secret field',
		'type'  => 'text',
	)
);
// Adds a property called after the hidden collection to a visible one, and a
// rollup over it says the same unless the person names it.
$fixture_field(
	$fixture_board,
	array(
		'title'                 => 'Owners',
		'type'                  => 'relation',
		'related_collection_id' => $fixture_team,
	)
);
$fixture_back = (int) $GLOBALS['wpdb']->get_var( $GLOBALS['wpdb']->prepare( "SELECT post_id FROM {$GLOBALS['wpdb']->postmeta} WHERE meta_key = 'related_collection_id' AND meta_value = %s ORDER BY post_id DESC LIMIT 1", (string) $fixture_board ) );
$fixture_field(
	$fixture_team,
	array(
		'title'                    => 'Secret board / Owners (Count)',
		'type'                     => 'rollup',
		'rollup_relation_field_id' => $fixture_back,
		'rollup_target_field_id'   => 'title',
		'rollup_aggregator'        => 'count',
	)
);
update_post_meta( $fixture_board, '_cortext_hidden_from_ai', 1 );

// Named by its address, which holds the names of the ones above.
$fixture_salaries = $fixture_add( 'Secret salaries', array( 'post_parent' => $fixture_add( 'Office' ) ) );
update_post_meta( $fixture_salaries, '_cortext_hidden_from_ai', 1 );
$fixture_link = $fixture_field(
	$fixture_plans,
	array(
		'title' => 'Link',
		'type'  => 'url',
	)
);
update_post_meta( $fixture_plan, Relations::meta_key( $fixture_link ), get_permalink( $fixture_salaries ) );
\Cortext\FieldValues\UrlTitle::store( $fixture_plan, $fixture_link, get_permalink( $fixture_salaries ), 'Secret salaries' );
// The address the app copies.
$fixture_app_link = static fn( int $id, string $slug ): string => "http://127.0.0.1:1/wp-admin/admin.php?page=cortext&p=%2F{$slug}-{$id}";
$fixture_app      = $fixture_field(
	$fixture_plans,
	array(
		'title' => 'App link',
		'type'  => 'url',
	)
);
update_post_meta( $fixture_plan, Relations::meta_key( $fixture_app ), $fixture_app_link( $fixture_marta, 'marta-secret' ) );
update_post_meta( $fixture_plans, 'cortext_singular_name', 'Fixture plan' );
update_post_meta( $fixture_plans, 'cortext_document_icon', '{"type":"emoji","value":"🏥"}' );

$fixture_mention  = static fn( int $id, string $name ): string => sprintf( '<a class="cortext-mention" data-crtxt-mention="%1$d" href="http://127.0.0.1:1/?p=%1$d">%2$s</a>', $id, $name );
$fixture_handbook = $fixture_add(
	'Handbook',
	array(
		'post_content' => '<!-- wp:paragraph --><p>Ask ' . $fixture_mention( $fixture_marta, 'Marta Secret' ) . ', ' . $fixture_mention( $fixture_nia, 'Nia Secret' ) . ' or ' . $fixture_mention( $fixture_ana, 'Ana' ) . '. <a href="' . esc_url( get_permalink( $fixture_nia ) ) . '">Secret page</a> <a href="' . esc_url( get_permalink( $fixture_salaries ) ) . '">Secret pay</a> <a href="' . esc_url( $fixture_app_link( $fixture_marta, 'marta-secret' ) ) . '">Secret app link</a> <a title="a>b" href="http://127.0.0.1:1/?p=' . $fixture_marta . '">Secret title</a></p><!-- /wp:paragraph --><!-- wp:cortext/bookmark ' . wp_json_encode(
			array(
				'url'   => get_permalink( $fixture_salaries ),
				'title' => 'Secret salaries',
			)
		) . ' /--><!-- wp:cortext/data-view ' . wp_json_encode( array( 'collectionId' => $fixture_board ) ) . ' /-->',
	)
);

$fixture_request = new WP_REST_Request( 'POST', "/cortext/v1/documents/{$fixture_marta}/duplicate" );
update_post_meta( $fixture_marta, '_cortext_hidden_from_ai', 1 );
update_post_meta( $fixture_nia, '_cortext_hidden_from_ai', 1 );
$fixture_copy = rest_do_request( $fixture_request )->get_data();

fwrite(
	STDOUT,
	wp_json_encode(
		array(
			'team'     => $fixture_team,
			'plans'    => $fixture_plans,
			'plan'     => $fixture_plan,
			'ana'      => $fixture_ana,
			'marta'    => $fixture_marta,
			'omar'     => $fixture_omar,
			'day'      => $fixture_day,
			'board'    => $fixture_board,
			'handbook' => $fixture_handbook,
			'template' => $fixture_add( 'Fixture template', array( 'post_type' => 'crtxt_template' ) ),
			'copy'     => (int) ( $fixture_copy['id'] ?? $fixture_copy['post']['id'] ?? 0 ),
			'double'   => $fixture_double,
			'triple'   => $fixture_triple,
			'days'     => $fixture_days,
			'link'     => $fixture_link,
			'app'      => $fixture_app,
			'back'     => $fixture_back,
			'fields'   => array(
				'people' => $fixture_people,
				'names'  => $fixture_names,
				'cost'   => $fixture_cost,
			),
		)
	)
);
