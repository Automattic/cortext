<?php
/**
 * Deletes properties from a real database.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use PHPUnit\Framework\TestCase;

final class Test_Delete_Property extends TestCase {

	use DatabaseDocuments;

	protected function setUp(): void {
		wp_set_current_user( 1 );
	}

	protected function tearDown(): void {
		wp_set_current_user( 1 );
		$author = get_user_by( 'login', 'deletes-properties' );
		if ( $author ) {
			wp_delete_user( $author->ID );
		}
	}

	public function test_its_values_leave_documents_and_revisions_but_no_other_post(): void {
		$collection_id = self::create_collection( 'Books' );
		$author        = self::create_property( $collection_id, 'Author', 'text' );
		$pages         = self::create_property( $collection_id, 'Pages', 'number' );
		$row_id        = self::create_row( $collection_id, 'Dune', array( $author => 'Herbert', $pages => '600' ) );
		$trashed_id    = self::create_row( $collection_id, 'Emma', array( $author => 'Austen' ), 'trash' );
		$revision_id   = (int) _wp_put_post_revision( $row_id );
		update_metadata( 'post', $revision_id, "field-{$author}", 'Frank' );

		// Another plugin can use the same key on its own posts.
		$post_id          = (int) wp_insert_post( array( 'post_title' => 'Form entry' ) );
		$post_revision_id = (int) _wp_put_post_revision( $post_id );
		update_metadata( 'post', $post_id, "field-{$author}", 'Mine' );
		update_metadata( 'post', $post_revision_id, "field-{$author}", 'Mine too' );
		$this->assertSame( 'Herbert', get_post_meta( $row_id, "field-{$author}", true ) );

		wp_delete_post( $author, true );

		$this->assertSame(
			array(
				$post_id          => array( 'Mine' ),
				$post_revision_id => array( 'Mine too' ),
			),
			self::stored_values( $author )
		);
		$this->assertSame( '', get_post_meta( $row_id, "field-{$author}", true ), 'The cached value is gone too.' );
		$this->assertSame( '', get_post_meta( $trashed_id, "field-{$author}", true ) );
		$this->assertSame( '600', get_post_meta( $row_id, "field-{$pages}", true ) );
	}

	public function test_deleting_a_relation_clears_both_sides(): void {
		$tasks   = self::create_collection( 'Tasks' );
		$people  = self::create_collection( 'People' );
		$owner   = self::create_property( $tasks, 'Owner', 'relation', array( 'related_collection_id' => $people ) );
		$reverse = (int) get_post_meta( $owner, 'relation_reverse_field_id', true );
		$ana     = self::create_row( $people, 'Ana' );
		$task    = self::create_row( $tasks, 'Write' );
		$saved   = self::request( 'POST', "/wp/v2/crtxt_documents/{$task}", array( 'meta' => array( "field-{$owner}" => array( $ana ) ) ) );
		$this->assertSame( 200, $saved->get_status(), (string) wp_json_encode( $saved->get_data() ) );
		$this->assertSame( array( $ana => array( (string) $task ) ), self::stored_values( $reverse ) );

		wp_delete_post( $owner, true );

		$this->assertNull( get_post( $reverse ) );
		$this->assertSame( array(), self::stored_values( $owner ) );
		$this->assertSame( array(), self::stored_values( $reverse ) );
	}

	public function test_a_relation_lists_everything_that_goes_with_it(): void {
		$made   = self::albums_and_labels();
		$listed = self::dependents( $made['reverse'] );

		$this->assertSame(
			array(
				array( 'formula', 'Twice', 'Labels' ),
				array( 'relation', 'Label', 'Albums' ),
				array( 'rollup', 'Album count', 'Labels' ),
				array( 'rollup', 'Label city', 'Albums' ),
			),
			self::named( $listed )
		);
		$this->assertCount( 4, self::dependents( $made['label'] ), 'Either side lists the same.' );

		wp_delete_post( $made['reverse'], true );

		foreach ( $listed as $dependent ) {
			$this->assertNull( get_post( $dependent['id'] ), $dependent['title'] );
		}
		$this->assertNotNull( get_post( $made['city'] ) );
	}

	public function test_a_property_lists_the_rollups_other_collections_make_of_it(): void {
		$made = self::albums_and_labels();

		$this->assertSame( array( array( 'rollup', 'Label city', 'Albums' ) ), self::named( self::dependents( $made['city'] ) ) );
	}

	public function test_a_relation_to_its_own_collection_lists_its_other_side(): void {
		$tasks  = self::create_collection( 'Tasks' );
		$parent = self::create_property(
			$tasks,
			'Blocked by',
			'relation',
			array(
				'related_collection_id' => $tasks,
				'reverse_title'         => 'Blocks',
			)
		);

		$this->assertSame( array( array( 'relation', 'Blocks', 'Tasks' ) ), self::named( self::dependents( $parent ) ) );
	}

	public function test_a_trashed_collection_is_still_named(): void {
		$made = self::albums_and_labels();
		wp_trash_post( $made['albums'] );

		$this->assertContains( array( 'relation', 'Label', 'Albums' ), self::named( self::dependents( $made['reverse'] ) ) );
	}

	/**
	 * Its properties only count.
	 *
	 * @dataProvider hidden_statuses
	 * @param string $status Status of the collection the person can't read.
	 */
	public function test_a_collection_the_person_cannot_read_is_never_named( string $status ): void {
		$made   = self::albums_and_labels();
		$author = (int) wp_insert_user(
			array(
				'user_login' => 'deletes-properties',
				'user_pass'  => 'password',
				'role'       => 'author',
			)
		);
		wp_update_post(
			array(
				'ID'          => $made['labels'],
				'post_author' => $author,
			)
		);
		if ( 'trash' === $status ) {
			wp_trash_post( $made['albums'] );
		}
		wp_set_current_user( $author );

		$listed = self::dependents( $made['reverse'] );

		$this->assertSame( array( array( 'formula', 'Twice', 'Labels' ), array( 'rollup', 'Album count', 'Labels' ) ), self::named( $listed ) );
		$hidden = array_values( array_filter( $listed, static fn( array $dependent ): bool => ! isset( $dependent['collection'] ) ) );
		usort( $hidden, static fn( array $a, array $b ): int => $a <=> $b );
		$this->assertSame( array( array( 'type' => 'relation' ), array( 'type' => 'rollup' ) ), $hidden );

		$this->assertSame( 403, self::request( 'GET', "/cortext/v1/fields/{$made['label']}/dependents" )->get_status(), 'Nor can they ask from that side.' );
	}

	public static function hidden_statuses(): array {
		return array(
			'private' => array( 'private' ),
			'trashed' => array( 'trash' ),
		);
	}

	/**
	 * Albums and Labels, related, with a rollup on each side and a formula that
	 * reads the one in Labels.
	 *
	 * @return array<string,int>
	 */
	private static function albums_and_labels(): array {
		$albums  = self::create_collection( 'Albums' );
		$labels  = self::create_collection( 'Labels' );
		$city    = self::create_property( $labels, 'City', 'text' );
		$label   = self::create_property(
			$albums,
			'Label',
			'relation',
			array(
				'related_collection_id' => $labels,
				'reverse_title'         => 'Albums',
			)
		);
		$reverse = (int) get_post_meta( $label, 'relation_reverse_field_id', true );
		self::create_property(
			$albums,
			'Label city',
			'rollup',
			array(
				'rollup_relation_field_id' => $label,
				'rollup_target_field_id'   => $city,
				'rollup_aggregator'        => 'show_original',
			)
		);
		self::create_property(
			$labels,
			'Album count',
			'rollup',
			array(
				'rollup_relation_field_id' => $reverse,
				'rollup_aggregator'        => 'count',
			)
		);
		self::create_property( $labels, 'Twice', 'formula', array( 'expression' => 'prop("Album count") * 2' ) );

		return compact( 'albums', 'labels', 'city', 'label', 'reverse' );
	}

	private static function dependents( int $field_id ): array {
		$response = self::request( 'GET', "/cortext/v1/fields/{$field_id}/dependents" );
		self::assertSame( 200, $response->get_status(), (string) wp_json_encode( $response->get_data() ) );
		return $response->get_data();
	}

	/**
	 * Type, name and collection of each one that says them, sorted.
	 *
	 * @param array $dependents Answer of the route.
	 * @return array<int,string[]>
	 */
	private static function named( array $dependents ): array {
		$named = array();
		foreach ( $dependents as $dependent ) {
			if ( isset( $dependent['collection'] ) ) {
				$named[] = array( $dependent['type'], $dependent['title'], $dependent['collection']['title'] );
			}
		}
		sort( $named );
		return $named;
	}
}
