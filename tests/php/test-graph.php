<?php
/**
 * Tests for Cortext\Graph\Graph and Cortext\Rest\GraphController.
 *
 * The link queries are SQL that WorDBless can't run, so these tests feed
 * the links in through a stand-in `GraphEdges`. The e2e suite runs the real
 * queries.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests;

use Cortext\Collections\ViewConfig;
use Cortext\Fields\PropertyText;
use Cortext\Graph\Graph;
use Cortext\Graph\GraphEdges;
use Cortext\Graph\RelatedDocuments;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\DocumentPlacement;
use Cortext\PostType\Field;
use Cortext\Rest\GraphController;
use Cortext\Taxonomy\TraitTaxonomy;
use WorDBless\BaseTestCase;
use WP_REST_Request;
use WP_REST_Server;

final class Test_Graph extends BaseTestCase {

	use InMemoryPostsQuery;
	use InMemoryTermStore;

	private TraitTaxonomy $traits;

	/**
	 * Links the stand-in `GraphEdges` returns, by type.
	 *
	 * @var array<string,array<int,array{0:int,1:int}>>
	 */
	private array $links = array();

	/**
	 * Collections each relation field belongs to, for the stand-in.
	 *
	 * @var array<int,int[]>
	 */
	private array $field_collections = array();

	public function set_up(): void {
		parent::set_up();

		( new Document() )->register_post_type();
		( new Field() )->register_post_type();
		$this->traits = new TraitTaxonomy();
		$this->traits->register_taxonomy();
		$this->install_in_memory_term_store();
		$this->install_in_memory_posts_query();

		$this->links = array(
			GraphEdges::TYPE_MENTION  => array(),
			GraphEdges::TYPE_RELATION => array(),
			GraphEdges::TYPE_PARENT   => array(),
		);

		wp_set_current_user( $this->create_user( 'administrator' ) );
	}

	public function tear_down(): void {
		$this->uninstall_in_memory_posts_query();
		$this->uninstall_in_memory_term_store();
		wp_set_current_user( 0 );
		parent::tear_down();
	}

	public function test_workspace_returns_each_link_once(): void {
		$a = $this->create_document( 'A' );
		$b = $this->create_document( 'B' );
		$c = $this->create_document( 'C' );

		// Two mentions of B from A, a two-way relation stored on both sides,
		// and a mention plus a subpage between the same two pages.
		$this->link( GraphEdges::TYPE_MENTION, $a, $b );
		$this->link( GraphEdges::TYPE_MENTION, $a, $b );
		$this->link( GraphEdges::TYPE_RELATION, $b, $c );
		$this->link( GraphEdges::TYPE_RELATION, $c, $b );
		$this->link( GraphEdges::TYPE_MENTION, $c, $a );
		$this->link( GraphEdges::TYPE_PARENT, $c, $a );

		$graph = $this->graph()->workspace( GraphEdges::TYPES, 100 );

		$this->assertFalse( $graph['truncated'] );
		$this->assertEqualsCanonicalizing(
			array(
				"mention:{$a}-{$b}",
				"relation:{$b}-{$c}",
				"mention:{$c}-{$a}",
				"parent:{$c}-{$a}",
			),
			$this->edge_keys( $graph )
		);
		$this->assertSame(
			array(
				$a => 3,
				$b => 2,
				$c => 3,
			),
			$this->degrees( $graph )
		);

		$node = $this->node( $graph, $a );
		$this->assertSame( 'A', $node['title'] );
		$this->assertSame( 'page', $node['kind'] );
		$this->assertNull( $node['collection'] );
	}

	public function test_names_a_relation_from_each_side(): void {
		$publisher = $this->create_document( 'Penguin Classics' );
		$book      = $this->create_document( 'Emma' );
		$books     = $this->create_field( 'Books' );
		$owner     = $this->create_field( 'Publisher' );
		$featured  = $this->create_field( 'Featured' );
		$this->link( GraphEdges::TYPE_RELATION, $publisher, $book, $books );
		$this->link( GraphEdges::TYPE_RELATION, $book, $publisher, $owner );
		$this->link( GraphEdges::TYPE_RELATION, $publisher, $book, $featured );

		$graph = $this->graph()->workspace( GraphEdges::TYPES, 100 );

		// One line, named by each side's own fields.
		$this->assertCount( 1, $graph['edges'] );
		$this->assertSame(
			array(
				$publisher => array( 'Books', 'Featured' ),
				$book      => array( 'Publisher' ),
			),
			$graph['edges'][0]['names']
		);
	}

	public function test_leaves_out_relations_of_collections_the_viewer_cannot_read(): void {
		$publisher = $this->create_document( 'Penguin Classics' );
		$book      = $this->create_document( 'Emma' );
		$hidden    = $this->create_document( 'Contracts', 'private', get_current_user_id() );
		$books     = $this->create_field( 'Books' );
		$contract  = $this->create_field( 'Contract', $hidden );
		$this->link( GraphEdges::TYPE_RELATION, $publisher, $book, $books );
		$this->link( GraphEdges::TYPE_RELATION, $book, $publisher, $contract );

		wp_set_current_user( $this->create_user( 'author' ) );
		$graph = $this->graph()->workspace( GraphEdges::TYPES, 100 );

		$this->assertSame( array( $publisher => array( 'Books' ) ), $graph['edges'][0]['names'] );
	}

	public function test_rows_carry_their_collection(): void {
		$collection = $this->create_collection( 'Tasks' );
		update_post_meta( $collection, Document::COLLECTION_COLOR_META, 4 );
		$row  = $this->create_row( $collection, 'Write tests' );
		$page = $this->create_document( 'Plan' );
		$this->link( GraphEdges::TYPE_MENTION, $page, $row );

		$graph = $this->graph()->workspace( GraphEdges::TYPES, 100 );

		$node = $this->node( $graph, $row );
		$this->assertSame( 'row', $node['kind'] );
		$this->assertSame( $collection, $node['collection'] );
		// The map lists the collections it shows, so they can be told apart.
		$this->assertSame(
			array(
				array(
					'id'    => $collection,
					'title' => 'Tasks',
					'color' => 4,
				),
			),
			$graph['collections']
		);
	}

	public function test_sends_the_address_of_an_uploaded_icon(): void {
		$uploaded = $this->create_document( 'Uploaded' );
		$emoji    = $this->create_document( 'Emoji' );
		$gone     = $this->create_document( 'Deleted upload' );
		$image    = (int) wp_insert_attachment(
			array(
				'post_title'     => 'Logo',
				'post_mime_type' => 'image/png',
			),
			'2026/12/logo.png'
		);
		update_post_meta(
			$uploaded,
			DocumentIdentity::META_KEY,
			wp_json_encode(
				array(
					'type' => 'image',
					'id'   => $image,
				)
			)
		);
		update_post_meta(
			$emoji,
			DocumentIdentity::META_KEY,
			wp_slash(
				wp_json_encode(
					array(
						'type'  => 'emoji',
						'value' => '📘',
					)
				)
			)
		);
		update_post_meta(
			$gone,
			DocumentIdentity::META_KEY,
			wp_json_encode(
				array(
					'type' => 'image',
					'id'   => 999999,
				)
			)
		);
		$this->link( GraphEdges::TYPE_MENTION, $uploaded, $emoji );
		$this->link( GraphEdges::TYPE_MENTION, $uploaded, $gone );

		$graph = $this->graph()->workspace( GraphEdges::TYPES, 100 );

		$this->assertStringEndsWith( '2026/12/logo.png', $this->node( $graph, $uploaded )['icon_url'] );
		$this->assertArrayNotHasKey( 'icon_url', $this->node( $graph, $emoji ) );
		$this->assertArrayNotHasKey( 'icon_url', $this->node( $graph, $gone ) );
	}

	public function test_lists_a_collection_shown_on_its_own_and_skips_dropped_ones(): void {
		$tasks  = $this->create_collection( 'Tasks' );
		$people = $this->create_collection( 'People' );
		$page   = $this->create_document( 'Plan' );
		$alone  = $this->create_row( $people, 'Nobody links here' );
		$this->link( GraphEdges::TYPE_MENTION, $page, $tasks );
		$this->create_document( 'Unrelated' );

		$graph = $this->graph()->workspace( GraphEdges::TYPES, 100 );

		// The collection node lists itself; People has no linked document.
		$this->assertNotContains( $alone, array_column( $graph['nodes'], 'id' ) );
		$this->assertSame( array( $tasks ), array_column( $graph['collections'], 'id' ) );
	}

	public function test_only_includes_the_requested_types(): void {
		$a = $this->create_document( 'A' );
		$b = $this->create_document( 'B' );
		$c = $this->create_document( 'C' );
		$this->link( GraphEdges::TYPE_MENTION, $a, $b );
		$this->link( GraphEdges::TYPE_PARENT, $b, $c );

		$graph = $this->graph()->workspace( array( GraphEdges::TYPE_PARENT ), 100 );

		$this->assertSame( array( "parent:{$b}-{$c}" ), $this->edge_keys( $graph ) );
		$this->assertEqualsCanonicalizing( array( $b, $c ), array_column( $graph['nodes'], 'id' ) );
	}

	public function test_leaves_out_documents_the_viewer_cannot_read(): void {
		$admin   = get_current_user_id();
		$public  = $this->create_document( 'Public' );
		$other   = $this->create_document( 'Other' );
		$private = $this->create_document( 'Private', 'private', $admin );
		$this->link( GraphEdges::TYPE_MENTION, $public, $private );
		$this->link( GraphEdges::TYPE_MENTION, $public, $other );

		wp_set_current_user( $this->create_user( 'author' ) );
		$graph = $this->graph()->workspace( GraphEdges::TYPES, 100 );

		$this->assertEqualsCanonicalizing( array( $public, $other ), array_column( $graph['nodes'], 'id' ) );
		$this->assertSame( array( "mention:{$public}-{$other}" ), $this->edge_keys( $graph ) );
		// The hidden link doesn't count toward the degree either.
		$this->assertSame( 1, $this->node( $graph, $public )['degree'] );
	}

	public function test_leaves_out_trashed_documents_and_the_ones_left_alone(): void {
		$a       = $this->create_document( 'A' );
		$trashed = $this->create_document( 'Trashed' );
		$this->link( GraphEdges::TYPE_MENTION, $a, $trashed );
		wp_trash_post( $trashed );

		$graph = $this->graph()->workspace( GraphEdges::TYPES, 100 );

		// A's only link went to the trashed page, so A has nothing to show.
		$this->assertSame( array(), $graph['nodes'] );
		$this->assertSame( array(), $graph['edges'] );
	}

	public function test_limit_keeps_the_most_linked_documents(): void {
		$hub    = $this->create_document( 'Hub' );
		$spokes = array();
		for ( $i = 0; $i < 4; $i++ ) {
			$spokes[] = $this->create_document( "Spoke {$i}" );
			$this->link( GraphEdges::TYPE_MENTION, end( $spokes ), $hub );
		}
		$this->link( GraphEdges::TYPE_MENTION, $spokes[0], $spokes[1] );

		$graph = $this->graph()->workspace( GraphEdges::TYPES, 3 );

		$this->assertTrue( $graph['truncated'] );
		$this->assertEqualsCanonicalizing( array( $hub, $spokes[0], $spokes[1] ), array_column( $graph['nodes'], 'id' ) );
	}

	public function test_around_goes_as_deep_as_asked(): void {
		$center = $this->create_document( 'Center' );
		$near   = $this->create_document( 'Near' );
		$far    = $this->create_document( 'Far' );
		$this->create_document( 'Elsewhere' );
		$this->link( GraphEdges::TYPE_MENTION, $center, $near );
		$this->link( GraphEdges::TYPE_RELATION, $near, $far );

		$one = $this->graph()->around( $center, 1, GraphEdges::TYPES, 100 );
		$two = $this->graph()->around( $center, 2, GraphEdges::TYPES, 100 );

		$this->assertEqualsCanonicalizing( array( $center, $near ), array_column( $one['nodes'], 'id' ) );
		$this->assertEqualsCanonicalizing( array( $center, $near, $far ), array_column( $two['nodes'], 'id' ) );
		$this->assertEqualsCanonicalizing(
			array( "mention:{$center}-{$near}", "relation:{$near}-{$far}" ),
			$this->edge_keys( $two )
		);
	}

	public function test_around_keeps_the_center_without_links(): void {
		$center = $this->create_document( 'Alone' );

		$graph = $this->graph()->around( $center, 1, GraphEdges::TYPES, 100 );

		$this->assertSame( array( $center ), array_column( $graph['nodes'], 'id' ) );
		$this->assertSame( 0, $graph['nodes'][0]['degree'] );
	}

	public function test_around_does_not_go_through_unreadable_documents(): void {
		$admin   = get_current_user_id();
		$center  = $this->create_document( 'Center' );
		$private = $this->create_document( 'Private', 'private', $admin );
		$beyond  = $this->create_document( 'Beyond' );
		$this->link( GraphEdges::TYPE_MENTION, $center, $private );
		$this->link( GraphEdges::TYPE_MENTION, $private, $beyond );

		wp_set_current_user( $this->create_user( 'author' ) );
		$graph = $this->graph()->around( $center, 2, GraphEdges::TYPES, 100 );

		$this->assertSame( array( $center ), array_column( $graph['nodes'], 'id' ) );
		$this->assertSame( array(), $graph['edges'] );
	}

	public function test_around_marks_a_cut_neighborhood(): void {
		$center = $this->create_document( 'Center' );
		for ( $i = 0; $i < 3; $i++ ) {
			$this->link( GraphEdges::TYPE_MENTION, $center, $this->create_document( "Near {$i}" ) );
		}

		$graph = $this->graph()->around( $center, 1, GraphEdges::TYPES, 3 );

		$this->assertTrue( $graph['truncated'] );
		$this->assertCount( 3, $graph['nodes'] );
		$this->assertCount( 2, $graph['edges'] );
	}

	public function test_around_keeps_to_direct_links_when_the_next_ones_do_not_fit(): void {
		$center = $this->create_document( 'Center' );
		$near   = $this->create_document( 'Near' );
		$other  = $this->create_document( 'Other' );
		$this->link( GraphEdges::TYPE_MENTION, $center, $near );
		$this->link( GraphEdges::TYPE_MENTION, $center, $other );
		$this->link( GraphEdges::TYPE_MENTION, $near, $other );
		$far = array( $this->create_document( 'Far 1' ), $this->create_document( 'Far 2' ) );
		$this->link( GraphEdges::TYPE_MENTION, $near, $far[0] );
		$this->link( GraphEdges::TYPE_MENTION, $near, $far[1] );
		// One the person can't see doesn't count.
		$this->link( GraphEdges::TYPE_MENTION, $near, $this->create_document( 'Trashed', 'trash' ) );

		$fits = $this->graph()->around( $center, 2, GraphEdges::TYPES, 100, 5 );
		$over = $this->graph()->around( $center, 2, GraphEdges::TYPES, 100, 4 );
		$full = $this->graph()->around( $center, 2, GraphEdges::TYPES, 100, 2 );

		$this->assertCount( 5, $fits['nodes'] );
		$this->assertFalse( $fits['truncated'] );
		foreach ( array( $over, $full ) as $graph ) {
			$this->assertEqualsCanonicalizing( array( $center, $near, $other ), array_column( $graph['nodes'], 'id' ) );
			$this->assertCount( 3, $graph['edges'] );
			$this->assertTrue( $graph['truncated'] );
		}
	}

	public function test_a_card_shows_the_first_properties_of_the_first_view(): void {
		$collection = $this->create_collection( 'Tasks' );
		$row        = $this->create_row( $collection, 'Write tests' );
		$notes      = $this->create_property( $collection, 'Notes', 'text', $row, 'Tom & Jerry' );
		$hidden     = $this->create_property( $collection, 'Hidden', 'text', $row, 'Not in the view' );
		$empty      = $this->create_property( $collection, 'Empty', 'text', $row, '' );
		$points     = $this->create_property( $collection, 'Points', 'number', $row, '5' );
		$status     = $this->create_property( $collection, 'Status', 'text', $row, 'Doing' );
		$last       = $this->create_property( $collection, 'Last', 'text', $row, 'One too many' );
		ViewConfig::save(
			$collection,
			array(
				'view_list' => array(
					array(
						'slug' => 'board',
						'view' => array(
							'type'    => 'board',
							'groupBy' => array( 'field' => "field-{$status}" ),
							'fields'  => array( 'title', "field-{$empty}", "field-{$notes}", "field-{$points}", "field-{$last}" ),
						),
					),
				),
			)
		);
		$this->register_route();

		$properties = rest_do_request( new WP_REST_Request( 'GET', "/cortext/v1/graph/{$row}/properties" ) )->get_data();

		$this->assertSame(
			array(
				array(
					'label' => 'Status',
					'value' => 'Doing',
				),
				array(
					'label' => 'Notes',
					'value' => 'Tom & Jerry',
				),
				array(
					'label' => 'Points',
					'value' => '5',
				),
			),
			$properties
		);
		$this->assertNotContains( PropertyText::name_for( (string) $hidden ), array_column( $properties, 'label' ) );
	}

	public function test_a_card_shows_every_property_of_a_view_that_chose_none(): void {
		$collection = $this->create_collection( 'Tasks' );
		$row        = $this->create_row( $collection, 'Write tests' );
		$this->create_property( $collection, 'Notes', 'text', $row, 'Soon' );
		$this->create_property( $collection, 'Owner', 'relation', $row, '' );
		$this->register_route();

		$response = rest_do_request( new WP_REST_Request( 'GET', "/cortext/v1/graph/{$row}/properties" ) );

		$this->assertSame( array( 'Notes' ), array_column( $response->get_data(), 'label' ) );
	}

	public function test_a_card_needs_a_readable_document(): void {
		$private = $this->create_document( 'Private', 'private', get_current_user_id() );
		$this->register_route();
		wp_set_current_user( $this->create_user( 'author' ) );

		$response = rest_do_request( new WP_REST_Request( 'GET', "/cortext/v1/graph/{$private}/properties" ) );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_route_returns_the_graph(): void {
		$a = $this->create_document( 'A' );
		$b = $this->create_document( 'B' );
		$this->link( GraphEdges::TYPE_MENTION, $a, $b );
		$this->register_route();

		$request = new WP_REST_Request( 'GET', '/cortext/v1/graph' );
		$request->set_param( 'center', $a );
		$response = rest_do_request( $request );

		$this->assertSame( 200, $response->get_status() );
		$this->assertEqualsCanonicalizing( array( $a, $b ), array_column( $response->get_data()['nodes'], 'id' ) );
	}

	public function test_route_refuses_people_without_workspace_access(): void {
		$this->register_route();
		wp_set_current_user( $this->create_user( 'subscriber' ) );

		$response = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/graph' ) );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_route_returns_404_for_an_unknown_center(): void {
		$this->register_route();

		$request = new WP_REST_Request( 'GET', '/cortext/v1/graph' );
		$request->set_param( 'center', 99999 );
		$response = rest_do_request( $request );

		$this->assertSame( 404, $response->get_status() );
	}

	public function test_route_hides_an_unreadable_center(): void {
		$center = $this->create_document( 'Private', 'private', get_current_user_id() );
		$this->register_route();
		wp_set_current_user( $this->create_user( 'author' ) );

		$request = new WP_REST_Request( 'GET', '/cortext/v1/graph' );
		$request->set_param( 'center', $center );
		$response = rest_do_request( $request );

		$this->assertSame( 403, $response->get_status() );
	}

	public function test_related_takes_one_document_per_property_first(): void {
		$albums = $this->create_collection( 'Albums' );
		$album  = $this->create_row( $albums, 'Kind of Blue' );
		$artist = $this->create_property( $albums, 'Artist', 'relation', $album, '' );
		$tracks = $this->create_property( $albums, 'Tracks', 'relation', $album, '' );
		$back   = $this->create_field( 'Album' );
		$miles  = $this->create_document( 'Miles Davis' );
		$first  = $this->create_document( 'So What' );
		$second = $this->create_document( 'Blue in Green' );
		$plan   = $this->create_document( 'Listening plan' );
		$this->link( GraphEdges::TYPE_MENTION, $plan, $album );
		$this->link( GraphEdges::TYPE_RELATION, $second, $album, $back );
		$this->link( GraphEdges::TYPE_RELATION, $album, $first, $tracks );
		$this->link( GraphEdges::TYPE_RELATION, $album, $second, $tracks );
		$this->link( GraphEdges::TYPE_RELATION, $album, $miles, $artist );

		$this->assertSame(
			array(
				'Miles Davis'    => 'Artist',
				'So What'        => 'Tracks',
				'Listening plan' => 'Mentions this',
				'Blue in Green'  => 'Tracks',
			),
			array_column( $this->related( $album ), 'link', 'title' )
		);
	}

	public function test_related_never_names_what_the_viewer_cannot_read(): void {
		$admin   = get_current_user_id();
		$page    = $this->create_document( 'Plan' );
		$shown   = $this->create_document( 'Notes' );
		$secret  = $this->create_document( 'Layoffs', 'private', $admin );
		$salary  = $this->create_document( 'Salary review', 'private', $admin );
		$hidden  = $this->create_document( 'Contracts', 'private', $admin );
		$linked  = $this->create_document( 'Acme' );
		$trashed = $this->create_document( 'Old draft' );
		$this->link( GraphEdges::TYPE_MENTION, $page, $secret );
		$this->link( GraphEdges::TYPE_MENTION, $salary, $page );
		$this->link( GraphEdges::TYPE_MENTION, $page, $shown );
		$this->link( GraphEdges::TYPE_MENTION, $page, $trashed );
		$this->link( GraphEdges::TYPE_RELATION, $page, $linked, $this->create_field( 'Contractor', $hidden ) );
		wp_trash_post( $trashed );

		wp_set_current_user( $this->create_user( 'author' ) );
		$related = $this->related( $page );

		$this->assertSame( array( 'Notes' ), array_column( $related, 'title' ) );
		$this->assertDoesNotMatchRegularExpression( '/Layoffs|Salary|Contract|Acme|Old draft/', (string) wp_json_encode( $related ) );
	}

	public function test_related_lists_the_rows_of_a_collection_the_viewer_can_read(): void {
		$tasks  = $this->create_collection( 'Tasks' );
		$shown  = $this->create_row( $tasks, 'Write tests' );
		$secret = $this->create_row( $tasks, 'Fire everyone' );
		$this->create_document( 'Elsewhere' );
		wp_update_post(
			array(
				'ID'          => $secret,
				'post_status' => 'private',
			)
		);

		$this->assertEqualsCanonicalizing( array( $shown, $secret ), array_column( $this->related( $tasks ), 'id' ) );

		wp_set_current_user( $this->create_user( 'author' ) );
		$related = $this->related( $tasks );

		$this->assertSame( array( $shown ), array_column( $related, 'id' ) );
		$this->assertStringNotContainsString( 'Fire everyone', (string) wp_json_encode( $related ) );
	}

	public function test_related_refuses_a_document_the_viewer_cannot_read(): void {
		$private = $this->create_document( 'Private', 'private', get_current_user_id() );
		$this->register_route();
		wp_set_current_user( $this->create_user( 'author' ) );

		$response = rest_do_request( new WP_REST_Request( 'GET', "/cortext/v1/graph/{$private}/related" ) );

		$this->assertSame( 403, $response->get_status() );
	}

	/**
	 * What the related route answers for a document.
	 *
	 * @param int $id Document id.
	 * @return array<int,array<string,mixed>>
	 */
	private function related( int $id ): array {
		$this->register_route();
		return rest_do_request( new WP_REST_Request( 'GET', "/cortext/v1/graph/{$id}/related" ) )->get_data()['documents'];
	}

	private function graph(): Graph {
		return new Graph( $this->edges() );
	}

	/**
	 * A `GraphEdges` that answers from the links added so far, filtered the
	 * way the SQL filters them.
	 */
	private function edges(): GraphEdges {
		return new class( $this->links, $this->field_collections ) extends GraphEdges {
			/**
			 * Keeps the links to answer with.
			 *
			 * @param array<string,array<int,array{0:int,1:int}>> $links       Links by type.
			 * @param array<int,int[]>                            $collections Collections by relation field.
			 */
			public function __construct( private array $links, private array $collections ) {}

			public function field_collections( array $field_ids ): array {
				return array_intersect_key( $this->collections, array_flip( $field_ids ) );
			}

			public function mentions( ?array $ids ): array {
				return $this->touching( GraphEdges::TYPE_MENTION, $ids );
			}

			public function relations( ?array $ids ): array {
				return $this->touching( GraphEdges::TYPE_RELATION, $ids );
			}

			public function parents( ?array $ids ): array {
				return $this->touching( GraphEdges::TYPE_PARENT, $ids );
			}

			private function touching( string $type, ?array $ids ): array {
				if ( null === $ids ) {
					return $this->links[ $type ];
				}
				return array_values(
					array_filter(
						$this->links[ $type ],
						static fn( array $pair ): bool => in_array( $pair[0], $ids, true ) || in_array( $pair[1], $ids, true )
					)
				);
			}
		};
	}

	private function register_route(): void {
		$GLOBALS['wp_rest_server'] = new WP_REST_Server();
		( new GraphController( $this->graph(), new RelatedDocuments( $this->edges() ) ) )->register();
		do_action( 'rest_api_init' );
	}

	private function link( string $type, int $source, int $target, int $field = 0 ): void {
		if ( GraphEdges::TYPE_RELATION === $type && 0 === $field ) {
			$field = $this->create_field( 'Related' );
		}
		$this->links[ $type ][] = $field ? array( $source, $target, $field ) : array( $source, $target );
	}

	private function create_field( string $title, int $collection = 0 ): int {
		$field                             = (int) wp_insert_post(
			array(
				'post_type'   => Field::POST_TYPE,
				'post_status' => 'publish',
				'post_title'  => $title,
			)
		);
		$this->field_collections[ $field ] = array( $collection ? $collection : $this->create_document( 'Collection' ) );
		return $field;
	}

	private function create_property( int $collection, string $title, string $type, int $row, string $value ): int {
		$field = $this->create_field( $title );
		update_post_meta( $field, 'type', $type );
		add_post_meta( $collection, 'cortext_fields', $field );
		if ( '' !== $value ) {
			update_post_meta( $row, "field-{$field}", $value );
		}
		return $field;
	}

	/**
	 * Each link as `type:source-target`.
	 *
	 * @param array{edges:array<int,array{source:int,target:int,type:string}>} $graph Graph payload.
	 * @return string[]
	 */
	private function edge_keys( array $graph ): array {
		return array_map(
			static fn( array $edge ): string => "{$edge['type']}:{$edge['source']}-{$edge['target']}",
			$graph['edges']
		);
	}

	/**
	 * Link count of each node, by id.
	 *
	 * @param array{nodes:array<int,array<string,mixed>>} $graph Graph payload.
	 * @return array<int,int>
	 */
	private function degrees( array $graph ): array {
		$degrees = array_column( $graph['nodes'], 'degree', 'id' );
		ksort( $degrees );
		return $degrees;
	}

	/**
	 * The node for a document.
	 *
	 * @param array{nodes:array<int,array<string,mixed>>} $graph Graph payload.
	 * @param int                                         $id    Document id.
	 * @return array<string,mixed>
	 */
	private function node( array $graph, int $id ): array {
		foreach ( $graph['nodes'] as $node ) {
			if ( $id === $node['id'] ) {
				return $node;
			}
		}
		$this->fail( "Node {$id} is not in the graph." );
	}

	private function create_document( string $title, string $status = 'publish', int $author = 0 ): int {
		return (int) wp_insert_post(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => $status,
				'post_title'  => $title,
				'post_author' => $author > 0 ? $author : get_current_user_id(),
			)
		);
	}

	private function create_collection( string $title ): int {
		$collection = $this->create_document( $title );
		$this->traits->ensure_mirror_term( $collection );
		return $collection;
	}

	private function create_row( int $collection, string $title ): int {
		$row = $this->create_document( $title );
		wp_set_object_terms( $row, array( TraitTaxonomy::term_id_for_trait( $collection ) ), TraitTaxonomy::TAXONOMY, false );
		DocumentPlacement::place_outside_tree( $row );
		return $row;
	}

	private function create_user( string $role ): int {
		return (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'cortext_', false ),
				'user_pass'  => 'password',
				'role'       => $role,
			)
		);
	}
}
