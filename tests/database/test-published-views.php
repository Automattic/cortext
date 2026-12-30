<?php
/**
 * Runs what visitors ask a published page for against a real database.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Block\DataView;
use Cortext\Block\PublishedView;
use Cortext\PostType\Document;
use Cortext\PostType\PublishedOnPages;
use Cortext\Taxonomy\TraitTaxonomy;
use PHPUnit\Framework\TestCase;
use WP_Query;
use WP_REST_Request;
use WP_REST_Response;

final class Test_Published_Views extends TestCase {

	private static int $collection_id = 0;

	/** Property the views filter and sort by without showing it. */
	private static string $status = '';

	private static string $amount = '';

	/** What the last page read brought. */
	private array $last_rows = array();

	private array $last_init = array();

	private string $last_cache = '';

	public static function setUpBeforeClass(): void {
		wp_set_current_user( 1 );
		self::$collection_id = self::create_document( 'Plans', 'private' );
		self::$status        = self::create_property( 'text' );
		self::$amount        = self::create_property( 'number' );
		$rows                = array(
			'Open one'  => array( 'open', '30', 'private' ),
			'Open two'  => array( 'open', '10', 'private' ),
			'Secret'    => array( 'secret', '20', 'private' ),
			'Unmarked'  => array( '', '', 'private' ),
			'Open page' => array( 'open', '40', 'publish' ),
			'Draft'     => array( 'open', '50', 'draft' ),
			'Trashed'   => array( 'open', '60', 'trash' ),
		);
		foreach ( $rows as $title => list( $status, $amount, $post_status ) ) {
			$row_id = self::create_document( $title, $post_status );
			wp_set_object_terms( $row_id, array( TraitTaxonomy::term_id_for_trait( self::$collection_id ) ), TraitTaxonomy::TAXONOMY );
			add_post_meta( $row_id, self::$status, $status );
			add_post_meta( $row_id, self::$amount, $amount );
		}
		$publish = array(
			'ID'          => self::$collection_id,
			'post_status' => 'publish',
		);
		PublishedOnPages::publish_with_page( static fn() => wp_update_post( $publish ) );
		wp_set_current_user( 0 );
	}

	protected function tearDown(): void {
		wp_set_current_user( 0 );
	}

	/**
	 * Every layout gives the rows its filters leave, in its order.
	 *
	 * @dataProvider layouts
	 *
	 * @param string $type Layout.
	 */
	public function test_visitors_get_only_the_rows_the_view_shows( string $type ): void {
		$rows = $this->rows_of( $this->publish_view( $type, 'is', 'open' ) );

		$this->assertSame( array( 'Open page', 'Open one', 'Open two' ), $rows );
	}

	public static function layouts(): array {
		return array(
			'table'    => array( 'table' ),
			'list'     => array( 'list' ),
			'grid'     => array( 'grid' ),
			'board'    => array( 'board' ),
			'calendar' => array( 'calendar' ),
		);
	}

	public function test_each_page_gives_the_rows_of_its_own_view(): void {
		$open  = $this->publish_view( 'table', 'is', 'open' );
		$other = $this->publish_view( 'table', 'isEmpty', '' );

		$this->assertSame( array( 'Open page', 'Open one', 'Open two' ), $this->rows_of( $open ) );
		$this->assertSame( array( 'Unmarked' ), $this->rows_of( $other ) );
	}

	public function test_a_filter_from_before_a_property_changed_type_still_applies(): void {
		$rows = $this->rows_of( $this->publish_view( 'table', 'isAny', array( '10', '20' ), self::$amount ) );

		$this->assertSame( array( 'Secret', 'Open two' ), $rows );
	}

	public function test_a_view_of_the_readers_own_documents_shows_visitors_none(): void {
		foreach ( array( 'isAny', 'isNone' ) as $operator ) {
			$this->assertSame( array(), $this->rows_of( $this->publish_view( 'table', $operator, array( 'me' ), 'created_by' ) ) );
		}
	}

	public function test_a_filter_on_documents_visitors_cannot_open_still_picks_the_same_rows(): void {
		wp_set_current_user( 1 );
		$client      = self::create_document( 'Hidden client', 'private' );
		$clients     = self::create_document( 'Hidden clients', 'private' );
		$relation    = self::create_property( 'relation' );
		$relation_id = (int) substr( $relation, 6 );
		update_post_meta( $relation_id, 'related_collection_id', $clients );
		$count    = self::create_property( 'rollup' );
		$count_id = (int) substr( $count, 6 );
		update_post_meta( $count_id, 'rollup_relation_field_id', $relation_id );
		update_post_meta( $count_id, 'rollup_aggregator', 'count' );
		$open_two = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'title'       => 'Open two',
			)
		)[0]->ID;
		add_post_meta( $open_two, $relation, (string) $client );
		$page_id = $this->publish_view( 'table', 'isAny', array( (string) $client ), $relation );
		wp_set_current_user( 0 );

		$this->assertSame( array( 'Open two' ), $this->rows_of( $page_id ) );
		// What a rollup reads there isn't the visitor's to know.
		$this->assertSame( array(), $this->rows_of( $this->publish_view( 'table', 'greaterThan', 0, $count ) ) );
		$this->assertSame( array(), $this->rows_of( $this->publish_view( 'table', 'lessThan', 1, $count ) ) );
	}

	public function test_a_page_tells_its_author_nothing_about_documents_they_cannot_open(): void {
		wp_set_current_user( 1 );
		$client   = self::create_document( 'Their client', 'private' );
		$relation = self::create_property( 'relation' );
		update_post_meta( (int) substr( $relation, 6 ), 'related_collection_id', self::create_document( 'Their clients', 'private' ) );
		$author_id = (int) wp_insert_user(
			array(
				'user_login' => uniqid( 'author' ),
				'user_pass'  => 'x',
				'role'       => 'author',
			)
		);
		wp_set_current_user( $author_id );

		foreach (
			array(
				array( 'isAny', array( (string) $client ) ),
				array( 'isNone', array( (string) $client ) ),
				array( 'isEmpty', null ),
				array( 'isNotEmpty', null ),
			) as list( $operator, $value )
		) {
			$this->assertSame( array(), $this->rows_of( $this->publish_view( 'table', $operator, $value, $relation ) ), $operator );
		}
	}

	public function test_a_rollup_sort_tells_visitors_nothing_about_documents_they_cannot_open(): void {
		wp_set_current_user( 1 );
		$clients     = self::create_document( 'Sorted clients', 'private' );
		$relation    = self::create_property( 'relation' );
		$relation_id = (int) substr( $relation, 6 );
		update_post_meta( $relation_id, 'related_collection_id', $clients );
		$count    = self::create_property( 'rollup' );
		$count_id = (int) substr( $count, 6 );
		update_post_meta( $count_id, 'rollup_relation_field_id', $relation_id );
		update_post_meta( $count_id, 'rollup_aggregator', 'count' );
		$open_two = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'title'       => 'Open two',
			)
		)[0]->ID;
		add_post_meta( $open_two, $relation, (string) self::create_document( 'Sorted client', 'private' ) );
		wp_set_current_user( 0 );

		$rows = array();
		foreach ( array( 'asc', 'desc' ) as $direction ) {
			$rows[] = $this->rows_of(
				$this->publish_view(
					'table',
					'is',
					'open',
					'',
					array(
						'sort' => array(
							'field'     => $count,
							'direction' => $direction,
						),
					)
				)
			);
		}
		$this->assertCount( 3, $rows[0] );
		$this->assertSame( $rows[0], $rows[1] );
	}

	public function test_a_collection_without_an_address_is_in_no_public_list(): void {
		$lists = static function (): array {
			$rest = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
			$rest->set_query_params(
				array(
					'per_page' => 100,
					'_fields'  => 'id',
				)
			);
			$found = array( array_column( rest_do_request( $rest )->get_data(), 'id' ) );
			foreach ( array( array( 'p' => self::$collection_id ), array( 'posts_per_page' => 100 ), array( 's' => 'Plans' ) ) as $args ) {
				$query                   = new WP_Query();
				$GLOBALS['wp_the_query'] = $query;
				$found[]                 = wp_list_pluck( $query->query( $args + array( 'post_type' => Document::POST_TYPE ) ), 'ID' );
			}
			$block   = apply_filters(
				'query_loop_block_query_vars',
				array(
					'post_type'      => Document::POST_TYPE,
					'posts_per_page' => 100,
				)
			);
			$found[] = wp_list_pluck( ( new WP_Query( $block ) )->posts, 'ID' );
			return array_map( static fn( array $ids ): bool => in_array( self::$collection_id, $ids, true ), $found );
		};

		$this->assertSame( array( false, false, false, false, false ), $lists() );
		$this->assertFalse( get_oembed_response_data_for_url( get_permalink( self::$collection_id ), array() ) );

		// Publishing it opens its address.
		PublishedOnPages::open_address( self::$collection_id );
		$this->assertSame( array( true, true, true, true, true ), $lists() );
		update_post_meta( self::$collection_id, '_cortext_published_on_pages', 1 );
	}

	/**
	 * Groups name related documents, so a visitor gets only the ones they
	 * could open the collection of.
	 */
	public function test_groups_never_name_documents_visitors_cannot_open(): void {
		wp_set_current_user( 1 );
		$clients  = self::create_document( 'Clients', 'private' );
		$secret   = self::create_document( 'Secret client', 'private' );
		$draft    = self::create_document( 'Draft client', 'draft' );
		$relation = self::create_property( 'relation' );
		update_post_meta( (int) substr( $relation, 6 ), 'related_collection_id', $clients );
		$open_two = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'title'       => 'Open two',
			)
		)[0]->ID;
		add_post_meta( $open_two, $relation, (string) $secret );
		add_post_meta( $open_two, $relation, (string) $draft );
		wp_set_current_user( 0 );

		$page_id = $this->publish_view( 'table', 'is', 'open', '', array( 'groupBy' => array( 'field' => $relation ) ) );
		$this->assertSame( array( 'Open page', 'Open one', 'Open two' ), $this->rows_of( $page_id ) );
		$this->assertStringNotContainsString( 'client', (string) wp_json_encode( $this->last_rows ) );

		$publish = array(
			'ID'          => $clients,
			'post_status' => 'publish',
		);
		wp_set_current_user( 1 );
		PublishedOnPages::publish_with_page( static fn() => wp_update_post( $publish ) );
		wp_set_current_user( 0 );
		$this->rows_of( $page_id );
		$this->assertSame( array( 'Secret client', null, null ), array_map( static fn( array $row ): ?string => $row['group']['label'] ?? null, $this->last_rows ) );
	}

	public function test_groups_that_move_with_today_are_not_kept_past_midnight(): void {
		$group = array(
			'field'       => 'created_at',
			'granularity' => 'relative',
		);
		$rows  = $this->rows_of( $this->publish_view( 'table', 'is', 'open', '', array( 'groupBy' => $group ) ) );

		$this->assertCount( 3, $rows );
		$this->assertSame( 'today', $this->last_rows[0]['group']['value'] );
		$this->assertTrue( $this->last_init['daily'] );
		$this->assertGreaterThan( time(), $this->last_init['firstPage']['until'] );
		$this->assertStringNotContainsString( 'stale-while-revalidate', $this->last_cache );
	}

	/**
	 * A visitor gets the board's columns with the documents the view shows, and
	 * only those count.
	 */
	public function test_a_board_counts_only_what_the_view_shows(): void {
		wp_set_current_user( 1 );
		$stage = self::create_property( 'select' );
		update_post_meta( (int) substr( $stage, 6 ), 'options', wp_json_encode( array( array( 'value' => 'now' ), array( 'value' => 'later' ) ) ) );
		$this->give_values(
			$stage,
			array(
				'Open one'  => 'now',
				'Open two'  => 'now',
				'Secret'    => 'later',
				'Open page' => 'now',
				'Draft'     => 'now',
				'Trashed'   => 'later',
			)
		);
		wp_set_current_user( 0 );
		$init = $this->init_of( $this->publish_view( 'board', 'is', 'open', '', array( 'layout' => array( 'groupField' => $stage ) ) ) );
		$this->assertSame( 'columns', $init['mode'] );

		$first = $this->ask( $init, array( 'columns' => array( 'size' => 2 ) ) );
		$this->assertSame( array( 'Open page', 'Open one' ), self::titles( $first ) );
		$this->assertSame( array( array( 'option:now', 3, 2 ) ), array_map( static fn( array $column ): array => array( $column['key'], $column['total'], count( $column['ids'] ) ), $first['columns'] ) );

		$more = $this->ask(
			$init,
			array(
				'columns' => array(
					'only' => 'option:now',
					'from' => 2,
				),
			)
		);
		$this->assertSame( array( 'Open two' ), self::titles( $more ) );

		// Another property, or a column the view leaves empty, tells nothing.
		$other = $this->ask(
			$init,
			array(
				'columns' => array(
					'field' => self::$status,
					'only'  => 'option:later',
				),
			)
		);
		$this->assertSame( array( 0, 0 ), array( $other['columns'][0]['total'], count( $other['rows'] ) ) );
		// Neither can they ask for documents by ID.
		$secret = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'private',
				'title'       => 'Secret',
			)
		)[0]->ID;
		$kept   = $this->ask(
			$init,
			array(
				'columns' => array(
					'size' => 1,
					'keep' => array( $secret ),
				),
			)
		);
		$this->assertSame( array( 'Open page' ), self::titles( $kept ) );
		$this->assertSame( array(), $kept['columns'][0]['tail'] );
	}

	public function test_a_calendar_gives_visitors_only_the_documents_of_the_view(): void {
		wp_set_current_user( 1 );
		$due     = self::create_property( 'date' );
		$private = self::create_property( 'date' );
		$this->give_values(
			$due,
			array(
				'Open one'  => '2026-12-08',
				'Secret'    => '2026-12-08',
				'Open page' => '2027-03-01',
				'Draft'     => '2026-12-08',
			)
		);
		$this->give_values( $private, array( 'Open two' => '2026-12-08' ) );
		wp_set_current_user( 0 );
		$init = $this->init_of( $this->publish_view( 'calendar', 'is', 'open', '', array( 'layout' => array( 'dateField' => $due ) ) ) );
		$this->assertSame( 'days', $init['mode'] );

		$december = array(
			'from' => '2026-11-30',
			'to'   => '2027-01-03',
		);
		$first    = $this->ask( $init, array( 'days' => $december ) );
		$this->assertSame( array( 'Open one' ), self::titles( $first ) );
		$this->assertSame( 1, $first['days']['undated'] );

		$other = $this->ask( $init, array( 'days' => $december + array( 'field' => $private ) ) );
		$this->assertSame( array( 'Open one' ), self::titles( $other ) );

		$undated = $this->ask( $init, array( 'days' => array( 'list' => 'none' ) ) );
		$this->assertSame( array( 'Open two' ), self::titles( $undated ) );

		// Days without any don't say where the rest are.
		$empty = $this->ask(
			$init,
			array(
				'days' => array(
					'from' => '2026-10-01',
					'to'   => '2026-10-31',
				),
			)
		);
		$this->assertSame( array(), $empty['rows'] );
		$this->assertArrayNotHasKey( 'elsewhere', $empty['days'] );
	}

	public function test_a_table_has_no_columns_or_days_to_give(): void {
		$init = $this->init_of( $this->publish_view( 'table', 'is', 'open' ) );

		foreach ( array(
			array( 'columns' => array( 'field' => self::$status ) ),
			array(
				'days' => array(
					'field' => 'created_at',
					'from'  => '2026-12-01',
					'to'    => '2026-12-31',
				),
			),
		) as $asked ) {
			$this->assertSame( 400, $this->respond( $init, $asked )->get_status() );
		}
	}

	/**
	 * Gives documents of the collection a value, by title.
	 *
	 * @param string               $field_key Property.
	 * @param array<string,string> $values    Values.
	 */
	private function give_values( string $field_key, array $values ): void {
		foreach ( $values as $title => $value ) {
			$row = get_posts(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => array( 'publish', 'private', 'draft', 'trash' ),
					'title'       => $title,
				)
			)[0];
			add_post_meta( $row->ID, $field_key, $value );
		}
	}

	private static function titles( array $answer ): array {
		return array_map( static fn( array $row ): string => $row['title']['raw'], $answer['rows'] );
	}

	private function respond( array $init, array $params ): WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$request->set_query_params( $init['query'] + $params );
		return rest_do_request( $request );
	}

	private function ask( array $init, array $params ): array {
		$response = $this->respond( $init, $params );
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		$this->assertStringNotContainsString( self::$status, (string) wp_json_encode( $response->get_data() ) );
		return $response->get_data();
	}

	private function publish_view( string $type, string $operator, mixed $value, string $field = '', array $settings = array() ): int {
		$attributes = array(
			'collectionId' => self::$collection_id,
			'view'         => $settings + array(
				'type'         => $type,
				'fields'       => array( 'title' ),
				'fieldsByType' => array( $type => array() ),
				'sort'         => array(
					'field'     => self::$amount,
					'direction' => 'desc',
				),
				'filters'      => array(
					array(
						'field'    => '' === $field ? self::$status : $field,
						'operator' => $operator,
						'value'    => $value,
					),
				),
			),
		);
		$page_id    = self::create_document( 'Page', 'publish', get_comment_delimited_block_content( DataView::BLOCK_NAME, $attributes, '' ) );
		return $page_id;
	}

	/**
	 * How a page says its view loads.
	 *
	 * @param int $page_id Page.
	 */
	private function init_of( int $page_id ): array {
		$GLOBALS['post'] = get_post( $page_id );
		setup_postdata( $GLOBALS['post'] );
		$html = do_blocks( $GLOBALS['post']->post_content );
		wp_reset_postdata();
		$this->assertStringNotContainsString( self::$status, $html );
		preg_match( '#<script[^>]*>(.*)</script>#s', $html, $matches );
		return json_decode( $matches[1], true )['views'][0]['rows'];
	}

	/**
	 * Titles a visitor gets with what the page carries.
	 *
	 * @param int $page_id Page.
	 * @return string[]
	 */
	private function rows_of( int $page_id ): array {
		$init    = $this->init_of( $page_id );
		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$request->set_query_params( $init['query'] );
		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		$this->assertStringNotContainsString( self::$status, (string) wp_json_encode( $response->get_data() ) );
		$this->assertArrayHasKey( PublishedView::PARAM, $init['query'] );
		$rows             = $response->get_data()['rows'];
		$this->last_rows  = $rows;
		$this->last_init  = $init;
		$this->last_cache = $response->get_headers()['Cache-Control'] ?? '';
		if ( null !== $init['firstPage'] ) {
			$this->assertSame( array_column( $rows, 'id' ), array_column( $init['firstPage']['rows'], 'id' ) );
		}
		return array_map( static fn( array $row ): string => $row['title']['raw'], $rows );
	}

	private static function create_document( string $title, string $status, string $content = '' ): int {
		return (int) wp_insert_post(
			wp_slash(
				array(
					'post_type'    => Document::POST_TYPE,
					'post_status'  => $status,
					'post_title'   => $title,
					'post_content' => $content,
				)
			)
		);
	}

	private static function create_property( string $type ): string {
		$field_id = (int) wp_insert_post(
			array(
				'post_type'   => 'crtxt_field',
				'post_status' => 'private',
				'post_title'  => ucfirst( $type ),
				'post_parent' => self::$collection_id,
				'meta_input'  => array( 'type' => $type ),
			)
		);
		add_post_meta( self::$collection_id, 'cortext_fields', (string) $field_id );
		return "field-{$field_id}";
	}
}
