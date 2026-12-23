<?php
/**
 * Tests for Cortext\SubItems: the hierarchy a collection gets from a relation
 * to itself.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Documents\MembershipReconciler;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Relations;
use Cortext\Rest\DocumentsController;
use Cortext\SubItems;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_Error;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Sub_Items extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryReversePointerDelete;
	use InMemoryTermStore;

	private const LISTED = array( 'draft', 'private', 'publish' );

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new TraitTaxonomy() )->register_taxonomy();
		$trait_taxonomy = new TraitTaxonomy();
		add_action( 'added_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'updated_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		add_action( 'deleted_post_meta', array( $trait_taxonomy, 'sync_term_on_meta_change' ), 10, 4 );
		( new Field() )->register_post_type();

		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();
		$this->install_in_memory_reverse_pointer_delete();
		TraitTaxonomy::reset_wordbless_order();
	}

	public function tear_down(): void {
		wp_set_current_user( 0 );
		remove_all_filters( 'wordbless_wpdb_delete' );
		$this->uninstall_in_memory_reverse_pointer_delete();
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		parent::tear_down();
	}

	public function test_the_parent_property_and_its_reverse_define_the_hierarchy(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();

		$this->assertSame( $parent_field_id, SubItems::parent_field_id( $collection_id ) );
		$this->assertSame( $children_field_id, SubItems::children_field_id( $collection_id ) );
		$this->assertSame(
			array(
				'parent_field'   => "field-{$parent_field_id}",
				'children_field' => "field-{$children_field_id}",
			),
			SubItems::definition( $collection_id )
		);
	}

	public function test_removing_the_parent_property_turns_the_hierarchy_off(): void {
		[ $collection_id, $parent_field_id ] = $this->create_collection_with_sub_items();

		delete_post_meta( $collection_id, 'cortext_fields', (string) $parent_field_id );

		$this->assertSame( 0, SubItems::parent_field_id( $collection_id ) );
		$this->assertSame( 0, SubItems::children_field_id( $collection_id ) );
		$this->assertNull( SubItems::definition( $collection_id ) );
	}

	public function test_turning_off_keeps_the_properties_and_turning_on_again_reuses_them(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$parent = $this->create_row( $collection_id );
		$child  = $this->create_row( $collection_id );
		$this->set_parent( $child, $parent, $parent_field_id, $children_field_id );

		SubItems::turn_off( $collection_id );

		$this->assertNull( SubItems::definition( $collection_id ) );
		$this->assertSame(
			array(
				'enabled'        => false,
				'parent_field'   => "field-{$parent_field_id}",
				'children_field' => "field-{$children_field_id}",
			),
			SubItems::settings( $collection_id )
		);
		$this->assertSame( array(), SubItems::child_ids( $parent ), 'Trash and Archive leave the sub-items alone while they are off.' );
		$this->assertContains( $parent_field_id, Document::collection_field_ids( $collection_id ) );
		$this->assertSame( array( $parent ), Relations::relation_values( $child, $parent_field_id ) );

		$this->assertTrue( SubItems::turn_on_again( $collection_id ) );
		$this->assertSame( $parent_field_id, SubItems::parent_field_id( $collection_id ) );
		$this->assertSame( array( $child ), SubItems::child_ids( $parent ) );
	}

	public function test_loops_are_rejected_while_sub_items_are_off(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$parent = $this->create_row( $collection_id );
		$child  = $this->create_row( $collection_id );
		$this->set_parent( $child, $parent, $parent_field_id, $children_field_id );
		SubItems::turn_off( $collection_id );

		$error = $this->set_parent( $parent, $child, $parent_field_id, $children_field_id );

		$this->assertInstanceOf( WP_Error::class, $error );
		$this->assertSame( 'cortext_sub_item_cycle', $error->get_error_code() );
	}

	public function test_there_is_nothing_to_turn_on_again_without_a_parent_property(): void {
		[ $collection_id, $parent_field_id ] = $this->create_collection_with_sub_items();
		SubItems::turn_off( $collection_id );
		delete_post_meta( $collection_id, 'cortext_fields', (string) $parent_field_id );

		$this->assertFalse( SubItems::turn_on_again( $collection_id ) );
	}

	public function test_a_document_cannot_go_under_itself_or_its_sub_items(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$top        = $this->create_row( $collection_id );
		$child      = $this->create_row( $collection_id );
		$grandchild = $this->create_row( $collection_id );
		$this->assertTrue( $this->set_parent( $child, $top, $parent_field_id, $children_field_id ) );
		$this->assertTrue( $this->set_parent( $grandchild, $child, $parent_field_id, $children_field_id ) );

		foreach ( array( $top, $child, $grandchild ) as $parent_id ) {
			$error = Relations::sync_relation_value( $top, $parent_field_id, array( $parent_id ) );

			$this->assertInstanceOf( WP_Error::class, $error );
			$this->assertSame( 'cortext_sub_item_cycle', $error->get_error_code() );
		}

		// The same link written from the other side: the grandchild taking its
		// own ancestor as a sub-item.
		$error = Relations::sync_relation_value( $grandchild, $children_field_id, array( $top ) );

		$this->assertInstanceOf( WP_Error::class, $error );
		$this->assertSame( 'cortext_sub_item_cycle', $error->get_error_code() );
		$this->assertSame( array(), Relations::relation_values( $top, $parent_field_id ) );
	}

	public function test_a_relation_that_is_not_the_hierarchy_allows_loops(): void {
		$collection_id = $this->create_collection();
		[ $field_id ]  = $this->create_relation_pair( $collection_id );
		$first         = $this->create_row( $collection_id );
		$second        = $this->create_row( $collection_id );

		$this->assertTrue( Relations::sync_relation_value( $first, $field_id, array( $second ) ) );
		$this->assertTrue( Relations::sync_relation_value( $second, $field_id, array( $first ) ) );
		$this->assertSame( array( $first ), Relations::relation_values( $second, $field_id ) );
	}

	public function test_a_loop_is_caught_while_the_other_half_of_a_link_is_unwritten(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$first  = $this->create_row( $collection_id );
		$second = $this->create_row( $collection_id );

		// One save can write both properties. The first write lists the second
		// document as a sub-item before that document's parent is stored, so
		// only the walk down from the child sees the loop.
		add_post_meta( $first, Relations::meta_key( $children_field_id ), (string) $second );
		$error = Relations::sync_relation_value( $first, $parent_field_id, array( $second ) );

		$this->assertInstanceOf( WP_Error::class, $error );
		$this->assertSame( 'cortext_sub_item_cycle', $error->get_error_code() );
	}

	/**
	 * Both halves are checked before either is written, in the order sent.
	 *
	 * @dataProvider orders_of_both_properties
	 *
	 * @param bool $parent_first Whether the save sends the parent property first.
	 */
	public function test_one_save_cannot_close_a_loop_with_both_properties( bool $parent_first ): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$this->serve_rest_as( 'administrator' );
		$first  = $this->create_row( $collection_id );
		$second = $this->create_row( $collection_id );

		$meta     = array(
			"field-{$parent_field_id}"   => array( $second ),
			"field-{$children_field_id}" => array( $second ),
		);
		$response = $this->update_meta( $first, $parent_first ? $meta : array_reverse( $meta, true ) );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_sub_item_cycle', $response->get_data()['code'] );
	}

	/**
	 * Orders a save can send the two properties in.
	 *
	 * @return array<string, array{bool}>
	 */
	public static function orders_of_both_properties(): array {
		return array(
			'parent first'    => array( true ),
			'sub-items first' => array( false ),
		);
	}

	public function test_one_save_with_both_properties_counts_every_level(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$this->serve_rest_as( 'administrator' );
		$chain = array( $this->create_row( $collection_id ) );
		for ( $level = 1; $level < SubItems::MAX_DEPTH; $level++ ) {
			$chain[] = $this->create_row( $collection_id );
			$this->assertTrue( $this->set_parent( $chain[ $level ], $chain[ $level - 1 ], $parent_field_id, $children_field_id ) );
		}
		$row = $this->create_row( $collection_id );

		// Either change fits by itself; together they go one level too deep.
		$response = $this->update_meta(
			$row,
			array(
				"field-{$parent_field_id}"   => array( end( $chain ) ),
				"field-{$children_field_id}" => array( $this->create_row( $collection_id ) ),
			)
		);

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_sub_item_too_deep', $response->get_data()['code'] );
	}

	public function test_rejoining_a_collection_cannot_close_a_loop(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$top    = $this->create_row( $collection_id );
		$middle = $this->create_row( $collection_id );
		$bottom = $this->create_row( $collection_id );
		$this->set_parent( $middle, $top, $parent_field_id, $children_field_id );
		$this->set_parent( $bottom, $middle, $parent_field_id, $children_field_id );

		// The middle document leaves: its links come off the other two, but it
		// keeps its own values. Meanwhile the old top goes under the old bottom.
		$reconciler = new MembershipReconciler();
		wp_set_object_terms( $middle, array(), TraitTaxonomy::TAXONOMY, false );
		$reconciler->left( $middle, $collection_id, array() );
		delete_post_meta( $top, Relations::meta_key( $children_field_id ), (string) $middle );
		delete_post_meta( $bottom, Relations::meta_key( $parent_field_id ), (string) $middle );
		$this->assertTrue( $this->set_parent( $top, $bottom, $parent_field_id, $children_field_id ) );

		wp_set_object_terms( $middle, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );
		$reconciler->joined( $middle, $collection_id );

		// Taking both old links back would read middle, top, bottom, middle.
		$seen    = array();
		$current = $middle;
		while ( $current > 0 && ! isset( $seen[ $current ] ) ) {
			$seen[ $current ] = true;
			$current          = Relations::relation_values( $current, $parent_field_id )[0] ?? 0;
		}
		$this->assertSame( 0, $current, 'Walking up from the document that rejoined reaches the top level.' );
	}

	public function test_a_document_cannot_be_created_under_a_parent_at_the_depth_cap(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$chain = array( $this->create_row( $collection_id ) );
		for ( $level = 1; $level <= SubItems::MAX_DEPTH; $level++ ) {
			$next = $this->create_row( $collection_id );
			$this->set_parent( $next, end( $chain ), $parent_field_id, $children_field_id );
			$chain[] = $next;
		}
		$deepest = Relations::meta_key( $parent_field_id );

		$this->assertNull( SubItems::creation_error( array( $deepest => array( $chain[ SubItems::MAX_DEPTH - 1 ] ) ) ) );
		$this->assertNull( SubItems::creation_error( array( 'cortext_document_icon' => 'star' ) ) );
		$error = SubItems::creation_error( array( $deepest => array( end( $chain ) ) ) );
		$this->assertInstanceOf( WP_Error::class, $error );
		$this->assertSame( 'cortext_sub_item_too_deep', $error->get_error_code() );

		// Through REST the create fails before anything is inserted.
		$this->serve_rest_as( 'administrator' );
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents' );
		$request->set_param( 'title', 'One level too deep' );
		$request->set_param( 'status', 'private' );
		$request->set_param( 'cortext_trait', $collection_id );
		$request->set_param( 'meta', array( $deepest => array( end( $chain ) ) ) );

		$response = rest_do_request( $request );

		$this->assertSame( 400, $response->get_status() );
		$this->assertSame( 'cortext_sub_item_too_deep', $response->get_data()['code'] );
	}

	public function test_a_document_cannot_be_created_with_sub_items(): void {
		[ $collection_id, , $children_field_id ] = $this->create_collection_with_sub_items();
		$row                                     = $this->create_row( $collection_id );
		$key                                     = Relations::meta_key( $children_field_id );

		$error = SubItems::creation_error( array( $key => array( $row ) ) );

		$this->assertInstanceOf( WP_Error::class, $error );
		$this->assertSame( 'cortext_sub_items_on_create', $error->get_error_code() );
		$this->assertNull( SubItems::creation_error( array( $key => array() ) ) );
	}

	public function test_putting_a_document_under_another_from_the_parents_side_needs_edit_rights_on_it(): void {
		[ $collection_id, , $children_field_id ] = $this->create_collection_with_sub_items();
		$someone_elses                           = $this->create_row( $collection_id );
		$author_id                               = $this->serve_rest_as( 'author' );
		$own_parent                              = $this->create_row( $collection_id );
		$own_child                               = $this->create_row( $collection_id );
		// The author owns the collection and two of its documents, but not the third.
		foreach ( array( $collection_id, $own_parent, $own_child ) as $own_id ) {
			wp_update_post(
				array(
					'ID'          => $own_id,
					'post_author' => $author_id,
				)
			);
		}
		$key = Relations::meta_key( $children_field_id );

		$refused = $this->update_meta( $own_parent, array( $key => array( $someone_elses ) ) );
		$allowed = $this->update_meta( $own_parent, array( $key => array( $own_child ) ) );

		$this->assertSame( 403, $refused->get_status() );
		$this->assertSame( 'cortext_sub_item_forbidden', $refused->get_data()['code'] );
		$this->assertSame( 200, $allowed->get_status() );
	}

	public function test_nesting_stops_at_the_depth_cap(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$chain = array( $this->create_row( $collection_id ) );
		for ( $level = 1; $level < SubItems::MAX_DEPTH; $level++ ) {
			$next = $this->create_row( $collection_id );
			$this->assertTrue( $this->set_parent( $next, end( $chain ), $parent_field_id, $children_field_id ) );
			$chain[] = $next;
		}
		$row     = $this->create_row( $collection_id );
		$sub_row = $this->create_row( $collection_id );
		$this->assertTrue( $this->set_parent( $sub_row, $row, $parent_field_id, $children_field_id ) );

		// With a sub-item of its own, the row would reach one level too deep
		// under the last link of the chain; one link higher it fits.
		$too_deep = Relations::sync_relation_value( $row, $parent_field_id, array( end( $chain ) ) );

		$this->assertInstanceOf( WP_Error::class, $too_deep );
		$this->assertSame( 'cortext_sub_item_too_deep', $too_deep->get_error_code() );
		$this->assertTrue( Relations::sync_relation_value( $row, $parent_field_id, array( $chain[ SubItems::MAX_DEPTH - 2 ] ) ) );
	}

	public function test_rows_report_their_listed_parent_and_sub_item_count(): void {
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$parent        = $this->create_row( $collection_id );
		$child         = $this->create_row( $collection_id );
		$trashed_child = $this->create_row( $collection_id );
		$lone          = $this->create_row( $collection_id );
		$this->set_parent( $child, $parent, $parent_field_id, $children_field_id );
		$this->set_parent( $trashed_child, $parent, $parent_field_id, $children_field_id );
		wp_trash_post( $trashed_child );

		$hierarchy = SubItems::hierarchy_for_rows( array( $parent, $child, $lone ), $collection_id, self::LISTED );

		$this->assertSame( array( $child => $parent ), $hierarchy['parents'] );
		$this->assertSame( array( $parent => 1 ), $hierarchy['child_counts'] );

		// A parent in Trash is not listed, so its sub-item reports none.
		wp_trash_post( $parent );

		$this->assertSame( array(), SubItems::hierarchy_for_rows( array( $child ), $collection_id, self::LISTED )['parents'] );
	}

	public function test_a_collection_without_sub_items_reports_no_hierarchy(): void {
		$collection_id = $this->create_collection();
		$row           = $this->create_row( $collection_id );

		$this->assertSame(
			array(
				'parents'      => array(),
				'child_counts' => array(),
			),
			SubItems::hierarchy_for_rows( array( $row ), $collection_id, self::LISTED )
		);
	}

	public function test_top_level_condition_leaves_out_rows_with_a_listed_parent(): void {
		global $wpdb;

		$sql = SubItems::level_where( 'p', 12, array( 0 ), array( 'private', 'publish' ) );

		$this->assertStringStartsWith( "( NOT EXISTS ( SELECT 1 FROM {$wpdb->postmeta} AS sub_item_link INNER JOIN {$wpdb->posts} AS sub_item_parent ON sub_item_parent.ID = sub_item_link.meta_value", $sql );
		// A parent the listing does not show, such as one in Trash, leaves
		// the row at the top level.
		$this->assertStringContainsString( "sub_item_link.post_id = p.ID AND sub_item_link.meta_key = 'field-12' AND sub_item_parent.post_status IN ( 'private', 'publish' )", $sql );
	}

	public function test_sub_items_condition_matches_rows_that_point_at_one_of_the_parents(): void {
		$sql = SubItems::level_where( 'p', 12, array( 7, 9 ), array( 'private' ) );

		$this->assertStringStartsWith( '( EXISTS ( SELECT 1 FROM', $sql );
		// Naming a parent the listing does not show finds nothing.
		$this->assertStringContainsString( "sub_item_link.post_id = p.ID AND sub_item_link.meta_key = 'field-12' AND sub_item_parent.post_status IN ( 'private' ) AND sub_item_link.meta_value IN ( '7', '9' )", $sql );
	}

	public function test_the_top_level_can_be_listed_together_with_sub_items(): void {
		$sql = SubItems::level_where( 'p', 12, array( 0, 7 ), array( 'private' ) );

		$this->assertMatchesRegularExpression( "/^\( EXISTS .*IN \( '7' \) \) OR NOT EXISTS .*\)$/", $sql );
	}

	public function test_child_ids_cover_every_collection_with_sub_items(): void {
		[ $first_id, $first_parent_field, $first_children_field ]    = $this->create_collection_with_sub_items();
		[ $second_id, $second_parent_field, $second_children_field ] = $this->create_collection_with_sub_items();
		$parent       = $this->create_row( $first_id );
		$first_child  = $this->create_row( $first_id );
		$second_child = $this->create_row( $second_id );
		wp_set_object_terms(
			$parent,
			array( TraitTaxonomy::term_id_for_trait( $first_id ), TraitTaxonomy::term_id_for_trait( $second_id ) ),
			TraitTaxonomy::TAXONOMY,
			false
		);
		$this->set_parent( $first_child, $parent, $first_parent_field, $first_children_field );
		$this->set_parent( $second_child, $parent, $second_parent_field, $second_children_field );

		$child_ids = SubItems::child_ids( $parent );
		sort( $child_ids );

		$this->assertSame( array( $first_child, $second_child ), $child_ids );
		$this->assertSame( array(), SubItems::child_ids( $first_child ) );
	}

	public function test_a_move_places_a_document_among_its_new_siblings(): void {
		$tree = $this->create_movable_tree();

		$response = $this->move( $tree['hiring'], $tree, $tree['launch'], $tree['landing'], $tree['press'] );

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( $tree['launch'], $response->get_data()['parent'] );
		$this->assertArrayNotHasKey( 'previous_order', $response->get_data() );
		$this->assertSame( $tree['hiring'], $response->get_data()['post']['id'] );
		$this->assertSame( array( 'launch', 'press', 'hiring', 'landing', 'budget' ), $this->order_of( $tree ) );
	}

	public function test_a_document_goes_after_the_sub_items_of_the_one_it_is_dropped_on(): void {
		$tree = $this->create_movable_tree();

		$this->assertSame( 200, $this->move( $tree['hiring'], $tree, $tree['launch'] )->get_status() );
		$this->assertSame( array( 'launch', 'press', 'landing', 'budget', 'hiring' ), $this->order_of( $tree ) );
	}

	public function test_going_under_a_document_in_a_sorted_view_leaves_the_order_as_it_was(): void {
		$tree   = $this->create_movable_tree();
		$before = $this->order_of( $tree );
		$sort   = array(
			'field'     => 'title',
			'direction' => 'desc',
		);

		$this->assertSame( 200, $this->move( $tree['hiring'], $tree, $tree['launch'], null, null, $sort )->get_status() );
		$this->assertSame( 200, $this->move( $tree['press'], $tree, 0, null, null, $sort )->get_status() );
		$this->assertSame( $before, $this->order_of( $tree ) );
	}

	public function test_a_document_goes_right_next_to_its_only_neighbor(): void {
		$tree = $this->create_movable_tree();

		// The page ends at Launch, and the next one starts with Hiring.
		$this->assertSame( 200, $this->move( $tree['budget'], $tree, 0, null, $tree['launch'] )->get_status() );
		$this->assertSame( array( 'launch', 'budget', 'press', 'landing', 'hiring' ), $this->order_of( $tree ) );

		// The page starts at Hiring.
		$this->assertSame( 200, $this->move( $tree['budget'], $tree, 0, $tree['hiring'] )->get_status() );
		$this->assertSame( array( 'launch', 'press', 'landing', 'budget', 'hiring' ), $this->order_of( $tree ) );
	}

	/**
	 * A refused move leaves the order and the parents as they were.
	 *
	 * @dataProvider refused_moves
	 *
	 * @param string      $moved  Document to move.
	 * @param string|null $target Its new parent, or null for the top level.
	 * @param string|null $before Sibling after it.
	 * @param string      $code   Error code.
	 */
	public function test_a_refused_move_changes_nothing( string $moved, ?string $target, ?string $before, string $code ): void {
		$tree         = $this->create_movable_tree();
		$before_order = $this->order_of( $tree );

		$response = $this->move(
			$tree[ $moved ],
			$tree,
			null === $target ? 0 : $tree[ $target ],
			null === $before ? null : $tree[ $before ]
		);

		$this->assertSame( $code, $response->get_data()['code'] );
		$this->assertSame( $before_order, $this->order_of( $tree ) );
		$this->assertSame( array( $tree['launch'] ), Relations::relation_values( $tree['press'], $tree['parent_field'] ) );
	}

	/**
	 * Moves the server refuses: document, new parent, sibling after it, error.
	 *
	 * @return array<string,array{0:string,1:string|null,2:string|null,3:string}>
	 */
	public static function refused_moves(): array {
		return array(
			'under itself'                        => array( 'launch', 'launch', null, 'cortext_sub_item_cycle' ),
			'under its own sub-item'              => array( 'launch', 'press', null, 'cortext_sub_item_cycle' ),
			'next to a document of another level' => array( 'hiring', 'launch', 'budget', 'cortext_reorder_invalid_neighbors' ),
			'to the top level next to a sub-item' => array( 'press', null, 'landing', 'cortext_reorder_invalid_neighbors' ),
			'to the top level without a place'    => array( 'press', null, null, 'cortext_reorder_neighbor_required' ),
		);
	}

	public function test_a_move_stops_at_the_depth_cap(): void {
		$tree      = $this->create_movable_tree();
		$parent_id = $tree['landing'];
		for ( $depth = 2; $depth < SubItems::MAX_DEPTH; $depth++ ) {
			$child_id = $this->create_row( $tree['collection'] );
			$this->set_parent( $child_id, $parent_id, $tree['parent_field'], $tree['children_field'] );
			$parent_id = $child_id;
		}
		$this->set_parent( $tree['budget'], $tree['hiring'], $tree['parent_field'], $tree['children_field'] );
		$before = $this->order_of( $tree );

		// Hiring fits, but the sub-item it takes along doesn't.
		$response = $this->move( $tree['hiring'], $tree, $parent_id );

		$this->assertSame( 'cortext_sub_item_too_deep', $response->get_data()['code'] );
		$this->assertSame( $before, $this->order_of( $tree ) );
	}

	public function test_a_move_needs_edit_rights_on_the_document_and_its_new_parent(): void {
		$tree   = $this->create_movable_tree();
		$before = $this->order_of( $tree );
		$denied = 0;
		$deny   = static function ( $caps, $cap, $user_id, $args ) use ( &$denied ) {
			return 'edit_post' === $cap && ( $args[0] ?? 0 ) === $denied ? array( 'do_not_allow' ) : $caps;
		};
		add_filter( 'map_meta_cap', $deny, 10, 4 );

		$denied   = $tree['launch'];
		$response = $this->move( $tree['hiring'], $tree, $tree['launch'] );
		$this->assertSame( 403, $response->get_status() );
		$this->assertSame( 'cortext_sub_item_parent_forbidden', $response->get_data()['code'] );

		// Its sub-items can still change places, or leave.
		$this->assertSame( 200, $this->move( $tree['landing'], $tree, $tree['launch'], $tree['press'] )->get_status() );
		$this->assertSame( 200, $this->move( $tree['press'], $tree, $tree['launch'], $tree['landing'] )->get_status() );

		$denied = $tree['hiring'];
		$this->assertSame( 403, $this->move( $tree['hiring'], $tree, $tree['launch'] )->get_status() );
		remove_filter( 'map_meta_cap', $deny, 10 );

		$this->assertSame( $before, $this->order_of( $tree ) );
	}

	public function test_a_parent_that_cannot_be_saved_takes_the_place_back(): void {
		$tree   = $this->create_movable_tree();
		$before = $this->order_of( $tree );
		$fail   = static fn() => new WP_Error( 'cortext_test_failed', 'Failed.', array( 'status' => 500 ) );
		add_filter( 'rest_pre_insert_' . Document::POST_TYPE, $fail, 99 );

		$between = $this->move( $tree['hiring'], $tree, $tree['launch'], $tree['landing'], $tree['press'] );
		$inside  = $this->move( $tree['hiring'], $tree, $tree['launch'] );
		remove_filter( 'rest_pre_insert_' . Document::POST_TYPE, $fail, 99 );

		$this->assertSame( 'cortext_test_failed', $between->get_data()['code'] );
		$this->assertSame( 'cortext_test_failed', $inside->get_data()['code'] );
		$this->assertSame( $before, $this->order_of( $tree ) );
	}

	public function test_a_document_cannot_be_moved_under_another_while_sub_items_are_off(): void {
		$tree = $this->create_movable_tree();
		SubItems::turn_off( $tree['collection'] );

		$this->assertSame( 'cortext_sub_items_off', $this->move( $tree['hiring'], $tree, $tree['launch'] )->get_data()['code'] );
	}

	/**
	 * Launch (Press, Landing), Hiring and Budget, in that order, with the
	 * routes to move them.
	 *
	 * @return array<string,int> Document and property IDs by name.
	 */
	private function create_movable_tree(): array {
		( new DocumentsController() )->register();
		$this->serve_rest_as( 'administrator' );
		[ $collection_id, $parent_field_id, $children_field_id ] = $this->create_collection_with_sub_items();
		$tree  = array(
			'collection'     => $collection_id,
			'parent_field'   => $parent_field_id,
			'children_field' => $children_field_id,
		);
		$tt_id = TraitTaxonomy::term_taxonomy_id_for_trait( $collection_id );
		foreach ( array( 'launch', 'press', 'landing', 'hiring', 'budget' ) as $index => $name ) {
			$tree[ $name ] = $this->create_row( $collection_id );
			TraitTaxonomy::set_member_order( $tree[ $name ], $tt_id, ( $index + 1 ) * 100 );
		}
		foreach ( array( 'press', 'landing' ) as $name ) {
			$this->set_parent( $tree[ $name ], $tree['launch'], $parent_field_id, $children_field_id );
		}
		update_post_meta( $collection_id, '_cortext_manual_seeded', '1' );

		return $tree;
	}

	/**
	 * Asks for a move like the table does.
	 *
	 * @param int               $row_id    Document to move.
	 * @param array<string,int> $tree      The tree it's in.
	 * @param int               $parent_id Its new parent, 0 for the top level.
	 * @param int|null          $before_id Sibling after it.
	 * @param int|null          $after_id  Sibling before it.
	 * @param array|null        $sort      The view's sort.
	 */
	private function move( int $row_id, array $tree, int $parent_id, ?int $before_id = null, ?int $after_id = null, ?array $sort = null ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', "/cortext/v1/documents/{$row_id}/reorder" );
		$request->set_body_params(
			array(
				'collection_id' => $tree['collection'],
				'parent_id'     => $parent_id,
				'before_id'     => $before_id,
				'after_id'      => $after_id,
				'current_sort'  => $sort,
			)
		);
		return rest_do_request( $request );
	}

	/**
	 * The names of the tree's documents in the collection's order.
	 *
	 * @param array<string,int> $tree Document and property IDs by name.
	 * @return string[]
	 */
	private function order_of( array $tree ): array {
		$tt_id  = TraitTaxonomy::term_taxonomy_id_for_trait( $tree['collection'] );
		$orders = array_map(
			static fn( int $id ): int => TraitTaxonomy::member_order( $id, $tt_id ),
			array_diff_key( $tree, array_flip( array( 'collection', 'parent_field', 'children_field' ) ) )
		);
		asort( $orders );
		return array_keys( $orders );
	}

	/**
	 * Registers the document REST hooks and signs in a new user.
	 *
	 * @param string $role Role of the user.
	 * @return int User ID.
	 */
	private function serve_rest_as( string $role ): int {
		( new Document() )->register();
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		do_action( 'rest_api_init' );
		$user_id = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
		wp_set_current_user( $user_id );

		return $user_id;
	}

	private function update_meta( int $document_id, array $meta ): \WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/wp/v2/crtxt_documents/' . $document_id );
		$request->set_param( 'meta', $meta );
		return rest_do_request( $request );
	}

	/**
	 * Puts a document under a parent. WorDBless drops the INSERT `Relations`
	 * sends for the reverse side, so the sub-items property is written here.
	 *
	 * @param int $child_id          Document that becomes the sub-item.
	 * @param int $parent_id         Its parent.
	 * @param int $parent_field_id   The collection's parent property.
	 * @param int $children_field_id The collection's sub-items property.
	 * @return true|WP_Error
	 */
	private function set_parent( int $child_id, int $parent_id, int $parent_field_id, int $children_field_id ) {
		$result = Relations::sync_relation_value( $child_id, $parent_field_id, array( $parent_id ) );
		if ( true === $result ) {
			add_post_meta( $parent_id, Relations::meta_key( $children_field_id ), (string) $child_id );
		}
		return $result;
	}

	/**
	 * Creates a collection whose parent property is a relation to itself.
	 *
	 * @return array{0:int,1:int,2:int} Collection, parent property and sub-items property IDs.
	 */
	private function create_collection_with_sub_items(): array {
		$collection_id                           = $this->create_collection();
		[ $parent_field_id, $children_field_id ] = $this->create_relation_pair( $collection_id, false );
		SubItems::turn_on( $collection_id, $parent_field_id );

		return array( $collection_id, $parent_field_id, $children_field_id );
	}

	private function create_collection(): int {
		$collection_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Collection ' . wp_generate_uuid4(),
			)
		);
		( new TraitTaxonomy() )->ensure_mirror_term( $collection_id );

		return $collection_id;
	}

	/**
	 * Creates a relation from a collection to itself, with its reverse.
	 *
	 * @param int  $collection_id Collection document ID.
	 * @param bool $multiple      Whether the forward property holds several documents.
	 * @return array{0:int,1:int} Forward and reverse property IDs.
	 */
	private function create_relation_pair( int $collection_id, bool $multiple = true ): array {
		$ids = array();
		foreach ( array( $multiple, true ) as $is_multiple ) {
			$field_id = (int) wp_insert_post(
				array(
					'post_type'   => Field::POST_TYPE,
					'post_status' => 'private',
					'post_title'  => 'Relation ' . wp_generate_uuid4(),
					'meta_input'  => array(
						'type'                  => 'relation',
						'relation_multiple'     => $is_multiple ? '1' : '0',
						'related_collection_id' => (string) $collection_id,
					),
				)
			);
			add_post_meta( $collection_id, 'cortext_fields', (string) $field_id );
			$ids[] = $field_id;
		}
		update_post_meta( $ids[0], 'relation_reverse_field_id', (string) $ids[1] );
		update_post_meta( $ids[1], 'relation_reverse_field_id', (string) $ids[0] );

		return $ids;
	}

	private function create_row( int $collection_id ): int {
		$row_id = (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'post_title'  => 'Row ' . wp_generate_uuid4(),
			)
		);
		wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( $collection_id ) ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $row_id );

		return $row_id;
	}
}
