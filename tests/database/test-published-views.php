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
use Cortext\Documents\PublicPlaces;
use Cortext\PostType\Document;
use Cortext\PostType\PublishedOnPages;
use Cortext\Taxonomy\TraitTaxonomy;
use PHPUnit\Framework\TestCase;
use WP_Query;
use WP_REST_Request;

final class Test_Published_Views extends TestCase {

	private static int $collection_id = 0;

	/** Property the views filter and sort by without showing it. */
	private static string $status = '';

	private static string $amount = '';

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

	public function test_a_collection_without_an_address_is_in_no_public_list(): void {
		$lists = static function (): array {
			$rest  = new WP_REST_Request( 'GET', '/wp/v2/crtxt_documents' );
			$rest->set_query_params(
				array(
					'per_page' => 100,
					'_fields'  => 'id',
				)
			);
			$found = array( array_column( rest_do_request( $rest )->get_data(), 'id' ) );
			foreach ( array( array( 'p' => self::$collection_id ), array( 'posts_per_page' => 100 ), array( 's' => 'Plans' ) ) as $args ) {
				$query                    = new WP_Query();
				$GLOBALS['wp_the_query'] = $query;
				$found[]                  = wp_list_pluck( $query->query( $args + array( 'post_type' => Document::POST_TYPE ) ), 'ID' );
			}
			$block   = apply_filters( 'query_loop_block_query_vars', array( 'post_type' => Document::POST_TYPE, 'posts_per_page' => 100 ) );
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

	public function test_a_collection_without_an_address_is_public_only_while_a_page_shows_it(): void {
		$id = self::create_document( 'Trips', 'private' );
		( new TraitTaxonomy() )->ensure_mirror_term( $id );
		wp_set_current_user( 1 );
		PublishedOnPages::publish_with_page(
			static fn() => wp_update_post(
				array(
					'ID'          => $id,
					'post_status' => 'publish',
				)
			)
		);
		$block = static fn( array $more = array() ): string => get_comment_delimited_block_content( DataView::BLOCK_NAME, array( 'collectionId' => $id ) + $more, '' );
		$row   = self::create_document( 'Lisbon', 'private' );
		wp_set_object_terms( $row, array( TraitTaxonomy::term_id_for_trait( $id ) ), TraitTaxonomy::TAXONOMY );
		$in    = static fn(): array => array_column( PublicPlaces::for_document( get_post( $row ) )['in'], 'public', 'title' );
		$pages = static fn(): array => array_column( PublicPlaces::for_document( get_post( $id ) )['pages'], 'title' );

		self::create_document( 'Draft page', 'private', $block() );
		self::create_document( 'Hidden', 'publish', $block( array( 'metadata' => array( 'blockVisibility' => false ) ) ) );
		$this->assertSame( array(), $pages() );
		$this->assertSame( array( 'Trips' => false ), $in() );

		$page = self::create_document( 'Shop', 'publish', $block() );
		$this->assertSame( array( 'Shop' ), $pages() );
		$this->assertSame( array( 'Trips' => true ), $in() );
		$this->assertCount( 1, PublicPlaces::showing_row( get_post( $row ) ) );

		wp_update_post(
			array(
				'ID'          => $page,
				'post_status' => 'private',
			)
		);
		$this->assertSame( array(), $pages() );
		$this->assertSame( array( 'Trips' => false ), $in() );

		PublishedOnPages::open_address( $id );
		$this->assertNull( PublicPlaces::for_document( get_post( $id ) )['pages'] );
		$this->assertSame( array( 'Trips' => true ), $in() );
	}

	private function publish_view( string $type, string $operator, mixed $value, string $field = '' ): int {
		$attributes = array(
			'collectionId' => self::$collection_id,
			'view'         => array(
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
	 * Titles a visitor gets with what the page carries.
	 *
	 * @param int $page_id Page.
	 * @return string[]
	 */
	private function rows_of( int $page_id ): array {
		$GLOBALS['post'] = get_post( $page_id );
		setup_postdata( $GLOBALS['post'] );
		$html = do_blocks( $GLOBALS['post']->post_content );
		wp_reset_postdata();
		$this->assertStringNotContainsString( self::$status, $html );
		preg_match( '#<script[^>]*>(.*)</script>#s', $html, $matches );
		$init = json_decode( $matches[1], true )['views'][0]['rows'];

		$request = new WP_REST_Request( 'GET', '/cortext/v1/rows' );
		$request->set_query_params( $init['query'] );
		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		$this->assertStringNotContainsString( self::$status, (string) wp_json_encode( $response->get_data() ) );
		$this->assertArrayHasKey( PublishedView::PARAM, $init['query'] );
		$rows = $response->get_data()['rows'];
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
