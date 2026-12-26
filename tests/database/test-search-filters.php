<?php
/**
 * Runs the filters of the command palette's search against a real database:
 * what each one finds, and that nobody learns about documents, people or
 * places they can't open.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Database;

use Cortext\Documents;
use Cortext\Documents\SearchFilters;
use Cortext\Documents\SearchMatches;
use Cortext\Documents\SearchText;
use Cortext\PostType\Document;
use Cortext\Taxonomy\TraitTaxonomy;
use PHPUnit\Framework\TestCase;
use WP_REST_Request;

final class Test_Search_Filters extends TestCase {

	/**
	 * Documents made by the test, by name.
	 *
	 * @var array<string,int>
	 */
	private array $ids = array();

	/**
	 * People made by the test, by role.
	 *
	 * @var array<string,int>
	 */
	private array $users = array();

	protected function setUp(): void {
		wp_set_current_user( 1 );
		( new SearchText( 50, INF ) )->run();
		foreach ( array( 'editor', 'author', 'contributor' ) as $role ) {
			$this->users[ $role ] = wp_insert_user(
				array(
					'user_login'   => uniqid( $role ),
					'user_pass'    => 'x',
					'role'         => $role,
					'display_name' => "The $role",
				)
			);
		}
	}

	protected function tearDown(): void {
		foreach ( array_reverse( $this->ids ) as $id ) {
			wp_delete_post( $id, true );
		}
		require_once ABSPATH . 'wp-admin/includes/user.php';
		foreach ( $this->users as $id ) {
			wp_delete_user( $id );
		}
		SearchText::uninstall();
	}

	public function test_each_filter_narrows_the_search(): void {
		$old = gmdate( 'Y-m-d H:i:s', time() - 60 * DAY_IN_SECONDS );
		$this->document( 'title', array( 'post_title' => 'Walnut table' ) );
		$this->document( 'text', array( 'post_content' => '<p>Made of walnut</p>' ) );
		$this->document(
			'public',
			array(
				'post_title'  => 'Walnut for everyone',
				'post_status' => 'publish',
				'post_author' => $this->users['editor'],
			)
		);
		$this->document(
			'protected',
			array(
				'post_title'    => 'Walnut with a password',
				'post_status'   => 'publish',
				'post_password' => 'x',
			)
		);
		$this->document(
			'draft',
			array(
				'post_title'  => 'Walnut draft',
				'post_status' => 'draft',
				'post_date'   => $old,
			)
		);
		$this->document(
			'archived',
			array(
				'post_title'  => 'Walnut in the attic',
				'post_status' => Documents::STATUS_ARCHIVED,
			)
		);
		$this->document(
			'trashed',
			array(
				'post_title'  => 'Walnut in the bin',
				'post_status' => 'trash',
			)
		);

		$live = array( 'draft', 'protected', 'public', 'text', 'title' );
		$this->assertFinds( $live, array() );
		$this->assertFinds( array_diff( $live, array( 'text' ) ), array( 'titles_only' => true ) );
		$this->assertFinds( array( 'public' ), array( 'author' => $this->users['editor'] ) );
		$this->assertFinds( array( 'public' ), array( 'public' => true ) );
		$this->assertFinds( array( ...$live, 'archived' ), array( 'with_archived' => true ) );
		$this->assertFinds( array_diff( $live, array( 'draft' ) ), array( 'created' => 'month' ) );
		$this->assertFinds( $live, array( 'created' => 'year' ) );

		global $wpdb;
		$wpdb->update( $wpdb->posts, array( 'post_modified_gmt' => $old ), array( 'ID' => $this->ids['text'] ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery
		wp_cache_flush();
		$this->assertFinds( array_diff( $live, array( 'draft', 'text' ) ), array( 'edited' => 'month' ) );
		$this->assertFinds(
			array( 'public' ),
			array(
				'edited'      => 'today',
				'titles_only' => true,
				'author'      => $this->users['editor'],
			)
		);
	}

	public function test_a_place_has_what_is_inside_at_any_depth(): void {
		$this->tree( 1 );

		$this->assertFinds( array( 'child', 'collection', 'row', 'under-row' ), array( 'within' => $this->ids['page'] ) );
		$this->assertFinds( array( 'row', 'under-row' ), array( 'within' => $this->ids['collection'] ) );
		$this->assertFinds( array(), array( 'within' => $this->ids['under-row'] ) );
		$this->assertFinds( array(), array( 'within' => 999999 ) );

		$places = $this->places();
		$this->assertSame( array( 'child', 'collection', 'page', 'row' ), $places );
	}

	/**
	 * An archived row has only its archived collection.
	 */
	public function test_finds_a_row_archived_with_its_collection(): void {
		$this->tree( 1 );
		foreach ( array( 'collection', 'row' ) as $name ) {
			wp_update_post(
				array(
					'ID'          => $this->ids[ $name ],
					'post_status' => Documents::STATUS_ARCHIVED,
				)
			);
		}

		$this->assertNotContains( 'row', $this->find( array() ) );
		$found = $this->request( array( 'with_archived' => true ) )['documents'];
		$row   = current( wp_list_filter( $found, array( 'id' => $this->ids['row'] ) ) );
		$this->assertTrue( $row['archived'] );
	}

	/**
	 * Administrators and editors open everything. An author opens their own
	 * documents, and a contributor can't use Cortext.
	 */
	public function test_nobody_learns_about_what_they_cannot_open(): void {
		$author = $this->users['author'];
		$this->tree( 1 );
		$this->document( 'secret', array( 'post_title' => 'Walnut raises' ) );
		$this->document(
			'published',
			array(
				'post_title'  => 'Walnut in public',
				'post_status' => 'publish',
			)
		);
		$this->document(
			'mine',
			array(
				'post_title'  => 'Walnut of mine',
				'post_author' => $author,
				// Inside a private page of someone else.
				'post_parent' => $this->ids['page'],
			)
		);
		$this->document(
			'mine-in-published',
			array(
				'post_title'  => 'Walnut of mine in public',
				'post_author' => $author,
				'post_parent' => $this->ids['published'],
			)
		);
		// Mine under someone else's document, inside the published one.
		$this->document(
			'between',
			array(
				'post_title'  => 'Walnut between',
				'post_parent' => $this->ids['published'],
			)
		);
		$this->document(
			'mine-below',
			array(
				'post_title'  => 'Walnut of mine below',
				'post_author' => $author,
				'post_parent' => $this->ids['between'],
			)
		);
		$mine = array( 'mine', 'mine-below', 'mine-in-published' );
		$all  = array_diff( array_keys( $this->ids ), array( 'page' ) );

		foreach ( array( 1, $this->users['editor'] ) as $user_id ) {
			wp_set_current_user( $user_id );
			$this->assertFinds( $all, array() );
			$this->assertFinds( $mine, array( 'author' => $author ) );
			$this->assertFinds( array( 'between', 'mine-below', 'mine-in-published' ), array( 'within' => $this->ids['published'] ) );
			$this->assertContains( 'The author', array_column( $this->values()['people'], 'name' ) );
			$this->assertTrue( SearchFilters::has_other_people() );
		}

		wp_set_current_user( $author );
		$filters = array(
			array(),
			array( 'titles_only' => true ),
			array( 'author' => $author ),
			array( 'edited' => 'today' ),
			array( 'created' => 'year' ),
			array( 'with_archived' => true ),
		);
		foreach ( $filters as $filter ) {
			$this->assertFinds( $mine, $filter );
			$this->assertSame( 3, $this->request( $filter )['total'] );
		}
		// Asking by someone else, or by a place that can't be named, is the
		// same as asking for something that doesn't exist.
		foreach ( array( array( 'author' => 1 ), array( 'public' => true ), array( 'within' => $this->ids['page'] ), array( 'within' => 999999 ) ) as $filter ) {
			$this->assertSame(
				array(
					'documents' => array(),
					'total'     => 0,
				),
				$this->request( $filter )
			);
		}
		// Not the one below, which would tell what it's inside of.
		$this->assertFinds( array( 'mine-in-published' ), array( 'within' => $this->ids['published'] ) );

		$values = $this->values();
		$this->assertSame( array( 'The author' ), array_column( $values['people'], 'name' ) );
		$this->assertSame( array( $this->ids['published'] ), array_column( $values['places'], 'id' ) );
		$this->assertFalse( SearchFilters::has_other_people() );

		foreach ( array( 0, $this->users['contributor'] ) as $user_id ) {
			wp_set_current_user( $user_id );
			foreach ( array( '/cortext/v1/documents', '/cortext/v1/documents/filter-values' ) as $route ) {
				$this->assertContains( rest_do_request( new WP_REST_Request( 'GET', $route ) )->get_status(), array( 401, 403 ) );
			}
		}
	}

	public function test_says_where_the_words_are(): void {
		$long = str_repeat( 'Nothing here. ', 300 );
		$this->document( 'body', array( 'post_content' => "<p>{$long}Uses W<strong>al</strong>nut and brass.</p>" ) );
		$this->document( 'link', array( 'post_content' => '<p>Follow <a href="https://www.walnut.example/bread/">this recipe</a>.</p>' ) );
		$this->document( 'card', array( 'post_content' => '<!-- wp:cortext/bookmark {"url":"https://trees.example/walnut","title":"Trees"} /-->' ) );
		$this->document( 'image', array( 'post_content' => '<!-- wp:image --><figure class="wp-block-image"><img src="/a.png" alt="A walnut chair"/></figure><!-- /wp:image -->' ) );
		$this->document(
			'title',
			array(
				'post_title'   => 'Wálnut & oak',
				'post_content' => '<p><a href="https://walnut.example">x</a></p>',
			)
		);

		$this->assertMatches( '/^…[\w. ]+Uses \[Walnut\] and brass\.$/', $this->line( 'body' ) );
		$this->assertSame( 'Link: [walnut].example/bread', $this->line( 'link' ) );
		$this->assertSame( 'Link: trees.example/[walnut]', $this->line( 'card' ) );
		$this->assertSame( 'Image: A [walnut] chair', $this->line( 'image' ) );
		// Its title already says why it's here.
		$this->assertSame( '', $this->line( 'title', 'wálnut' ) );

		// Each word in a different place.
		$this->assertSame( "Follow this [recipe].\nLink: [walnut].example/bread", $this->line( 'link', 'walnut recipe' ) );
	}

	/**
	 * The copy keeps the name in a mention as it was saved, so it can match a
	 * name the user can't see.
	 */
	public function test_a_line_never_names_what_the_user_cannot_open(): void {
		$secret = $this->document( 'secret', array( 'post_title' => 'Walnut raises' ) );
		$gone   = 999999;
		$this->document(
			'mine',
			array(
				'post_title'   => 'First weeks',
				'post_author'  => $this->users['author'],
				'post_content' => '<p>Ask about <a class="cortext-mention" data-crtxt-mention="' . $secret . '" href="#">Walnut raises</a>'
					. ' and <span class="cortext-person-mention" data-crtxt-user="' . $gone . '">Walnut <u><span style="x">Smith</span></u></span>'
					. ' or <span data-crtxt-property="field-1">Walnut value</span> soon.</p>',
			)
		);

		$this->assertSame( 'Ask about [Walnut] raises and or soon.', $this->line( 'mine' ) );

		wp_set_current_user( $this->users['author'] );
		$this->assertSame( 'Ask about and or soon.', $this->line( 'mine' ) );
		$this->assertStringNotContainsString( 'raises', (string) wp_json_encode( $this->request( array() ) ) );
		$this->assertStringNotContainsString( 'Smith', (string) wp_json_encode( $this->request( array() ) ) );
	}

	/**
	 * The documents a result mentions are read together, not one by one.
	 */
	public function test_mentions_do_not_add_a_query_each(): void {
		global $wpdb;
		$content = '<p>Walnut</p>';
		foreach ( range( 1, 6 ) as $number ) {
			$id       = $this->document( "mentioned $number", array( 'post_title' => "Mentioned $number" ) );
			$content .= '<p><a class="cortext-mention" data-crtxt-mention="' . $id . '" href="#">Old name</a></p>';
		}
		$hub = $this->document( 'hub', array( 'post_content' => $content ) );

		wp_cache_flush();
		$post = get_post( $hub );
		wp_get_current_user()->has_cap( 'read' );
		$before = $wpdb->num_queries;
		$text   = SearchMatches::readable_text( $post->post_content );

		$this->assertStringContainsString( 'Mentioned 6', $text );
		$this->assertLessThanOrEqual( 3, $wpdb->num_queries - $before );
	}

	/**
	 * A property has the name its collection gives it.
	 */
	public function test_names_a_property_only_when_its_collection_can_be_read(): void {
		$this->tree( 1 );
		$field = $this->document(
			'field',
			array(
				'post_type'   => 'crtxt_field',
				'post_title'  => 'Bonus',
				'post_parent' => $this->ids['collection'],
				'meta_input'  => array( 'type' => 'text' ),
			)
		);
		update_post_meta( $this->ids['collection'], 'cortext_fields', (string) $field );
		wp_update_post(
			array(
				'ID'           => $this->ids['row'],
				'post_author'  => $this->users['author'],
				'post_content' => '<p>Plain start.</p>',
			)
		);
		add_post_meta( $this->ids['row'], "field-{$field}", 'Seventy hazelnuts' );

		$this->assertSame( 'Bonus: Seventy [hazelnut]s', $this->line( 'row', 'hazelnut' ) );

		wp_set_current_user( $this->users['author'] );
		$this->assertSame( 'Plain start.', $this->line( 'row', 'hazelnut' ) );
		$found = $this->request( array( 'search' => 'hazelnut' ) );
		$this->assertStringNotContainsString( 'Bonus', (string) wp_json_encode( $found ) );
		$this->assertStringNotContainsString( 'tasks', (string) wp_json_encode( $found ) );
	}

	/**
	 * A page with a page inside, and one more level through a collection.
	 *
	 * @param int $author Who creates them.
	 */
	private function tree( int $author ): void {
		$post = array( 'post_author' => $author );
		$this->document( 'page', array( 'post_title' => 'Team' ) + $post );
		$this->document(
			'child',
			array(
				'post_title'  => 'Walnut child',
				'post_parent' => $this->ids['page'],
			) + $post
		);
		$collection = $this->document(
			'collection',
			array(
				'post_title'  => 'Walnut tasks',
				'post_parent' => $this->ids['child'],
			) + $post
		);
		( new TraitTaxonomy() )->ensure_mirror_term( $collection );
		add_post_meta( $collection, 'cortext_fields', 0 );
		$row = $this->document( 'row', array( 'post_title' => 'Walnut row' ) + $post );
		wp_set_object_terms( $row, array( TraitTaxonomy::term_id_for_trait( $collection ) ), TraitTaxonomy::TAXONOMY );
		$this->document(
			'under-row',
			array(
				'post_title'  => 'Walnut under a row',
				'post_parent' => $row,
			) + $post
		);
	}

	private function document( string $name, array $post ): int {
		$id = wp_insert_post(
			wp_slash(
				array(
					'post_type'   => Document::POST_TYPE,
					'post_status' => 'private',
					'post_author' => 1,
					'post_title'  => 'Untitled',
					...$post,
				)
			),
			true
		);
		$this->assertIsInt( $id );
		$this->ids[ $name ] = $id;
		return $id;
	}

	private function request( array $params ): array {
		global $wpdb;
		$request = new WP_REST_Request( 'GET', '/cortext/v1/documents' );
		$request->set_query_params(
			$params + array(
				'search'          => 'walnut',
				'include_matches' => true,
				'per_page'        => 100,
			)
		);
		$response = rest_do_request( $request );
		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( '', $wpdb->last_error );
		return $response->get_data();
	}

	/**
	 * Names of the documents of this test that a search finds.
	 *
	 * @param array $params Filters.
	 * @return string[]
	 */
	private function find( array $params ): array {
		return array_values( array_intersect( array_flip( $this->ids ), array_map( fn( int $id ): string => (string) array_search( $id, $this->ids, true ), array_column( $this->request( $params )['documents'], 'id' ) ) ) );
	}

	private function assertFinds( array $names, array $params ): void {
		$this->assertEqualsCanonicalizing( array_values( $names ), $this->find( $params ), (string) wp_json_encode( $params ) );
	}

	private function assertMatches( string $pattern, string $text ): void {
		$this->assertSame( 1, preg_match( $pattern, $text ), $text );
	}

	private function values(): array {
		global $wpdb;
		$values = rest_do_request( new WP_REST_Request( 'GET', '/cortext/v1/documents/filter-values' ) )->get_data();
		$this->assertSame( '', $wpdb->last_error );
		return $values;
	}

	/**
	 * Names of the places of this test that the filters offer.
	 *
	 * @return string[]
	 */
	private function places(): array {
		$names = array_keys( array_intersect( $this->ids, array_column( $this->values()['places'], 'id' ) ) );
		sort( $names );
		return $names;
	}

	/**
	 * What a result says under its title, with matches in brackets.
	 *
	 * @param string $name   Document.
	 * @param string $search Search.
	 */
	private function line( string $name, string $search = 'walnut' ): string {
		$found    = $this->request( array( 'search' => $search ) )['documents'];
		$document = current( wp_list_filter( $found, array( 'id' => $this->ids[ $name ] ) ) );
		$this->assertIsArray( $document, $name );
		return implode(
			"\n",
			array_map(
				static fn( array $line ): string => ( $line['label'] ? $line['label'] . ': ' : '' ) . implode(
					'',
					array_map( static fn( array $piece ): string => $piece['match'] ? "[{$piece['text']}]" : $piece['text'], $line['pieces'] )
				),
				$document['matches']['lines']
			)
		);
	}
}
