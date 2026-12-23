<?php
/**
 * Collections that share a title: files say which one they mean, so a
 * rebuild brings everything back where it was.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

use Cortext\Abilities\Abilities;
use Cortext\Documents;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderPaths;
use Cortext\Markdown\FolderSync;
use Cortext\Markdown\FrontMatter;
use Cortext\PostType\Document;
use Cortext\PostType\DocumentPlacement;
use Cortext\Relations;
use Cortext\Sync\Identity;
use Cortext\Taxonomy\TraitHierarchy;

final class Test_Folder_Names extends Folder_Test_Case {

	public function test_a_rebuild_tells_two_collections_of_the_same_title_apart(): void {
		$home = $this->collection( 'Tareas' );
		$work = $this->collection( 'Tareas' );
		$this->field( $home, 'Estado', 'text' );
		$this->field( $work, 'Estado', 'text' );
		$hours    = $this->field( $work, 'Horas', 'number' );
		$projects = $this->collection( 'Proyectos' );
		$relation = $this->field(
			$projects,
			'Tarea',
			'relation',
			array(
				'related_collection_id' => $work,
				'reverse_title'         => 'Proyecto',
				'relation_multiple'     => false,
				'reverse_multiple'      => false,
			)
		);
		$this->field(
			$projects,
			'Total',
			'rollup',
			array(
				'rollup_relation_field_id' => $relation,
				'rollup_target_field_id'   => $hours,
				'rollup_aggregator'        => 'sum',
			)
		);
		$bugs = $this->collection( 'Errores' );
		$this->field( $bugs, 'Grave', 'checkbox' );
		$this->ask( 'PUT', '/cortext/v1/documents/' . $bugs . '/kind-of', array( 'collection_ids' => array( $work ) ) );
		$this->row( $home, 'Barrer', array( 'Estado' => 'casa' ) );
		$paint = $this->row(
			$work,
			'Pintar',
			array(
				'Estado' => 'oficina',
				'Horas'  => 5,
			)
		);
		$this->row( $projects, 'Cohete', array( 'Tarea' => array( $paint ) ) );
		// Outside its collection's folder, and in both.
		$loose = $this->page( 'Suelta', 'Texto.' );
		$this->join( $loose, $work );
		$this->set( $loose, $work, array( 'Estado' => 'fuera' ) );
		$both = $this->page( 'Doble', 'Texto.' );
		$this->join( $both, $home, $work );
		$this->set( $both, $home, array( 'Estado' => 'una' ) );
		$this->set( $both, $work, array( 'Estado' => 'otra' ) );
		$this->start();

		$this->assertSame( array( $this->name( $work ) ), $this->entry( $loose, 'traits' ) );
		$this->assertSame( array( $this->name( $work ) ), $this->entry( $bugs, 'kind_of' ) );
		$this->assertSame( $this->name( $work ), $this->entry( $projects, 'properties' )[0]['collection'] );
		$this->assertSame( 'una', $this->entry( $both, 'Estado (' . $this->name( $home ) . ')' ) );
		$this->assertSame( 'otra', $this->entry( $both, 'Estado (' . $this->name( $work ) . ')' ) );
		$this->assertSame( array( 'Proyectos' ), $this->entry( $this->find( 'Cohete' ), 'traits' ) );

		$known = $this->known();
		$files = $this->files();
		$this->rebuild();
		$this->assertSame( $known, $this->known() );
		$this->assertSame( $files, $this->files() );
	}

	/**
	 * What's written before the document around it goes in that one's folder,
	 * not in the one of another with its title.
	 *
	 * @dataProvider data_what_holds_others
	 *
	 * @param bool $rows Rows in collections, or subpages in pages.
	 */
	public function test_what_is_older_than_what_holds_it_goes_in_the_right_folder( bool $rows ): void {
		// Files are first written oldest first, so this one goes before both.
		$before = $rows ? $this->collection( 'Antes' ) : 0;
		$inside = $rows ? $this->row( $before, 'Pintar' ) : $this->page( 'Pintar', 'Texto.' );
		$two    = array();
		foreach ( array( 'una', 'otra' ) as $which ) {
			$two[] = $rows ? $this->collection( 'Tareas' ) : $this->page( 'Tareas', $which );
			if ( $rows ) {
				$this->field( end( $two ), 'Estado', 'text' );
			}
		}
		if ( $rows ) {
			$this->field( $before, 'Nada', 'text' );
			$this->ask(
				'PATCH',
				'/cortext/v1/documents/' . $inside . '/traits',
				array(
					'add'    => array( $two[1] ),
					'remove' => array( $before ),
				)
			);
		} else {
			$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $inside, array( 'parent' => $two[1] ) );
		}
		$this->start();

		$paths = new FolderPaths();
		$this->assertSame( FolderPaths::stem( $paths->stored( $two[1] ) ), FolderPaths::dir( $paths->stored( $inside ) ) );
		$this->assertNotSame( $paths->stored( $two[0] ), $paths->stored( $two[1] ) );
		$known = $this->known();
		$this->rebuild();
		$this->assertSame( $known, $this->known() );
	}

	public static function data_what_holds_others(): array {
		return array(
			'rows in collections' => array( true ),
			'subpages in pages'   => array( false ),
		);
	}

	public function test_the_uuid_comes_when_a_title_repeats_and_goes_when_it_stops(): void {
		$first = $this->collection( 'Tareas' );
		$this->row( $first, 'Barrer' );
		$loose = $this->page( 'Suelta', 'Texto.' );
		$this->join( $loose, $first );
		$kind = $this->collection( 'Errores' );
		$this->ask( 'PUT', '/cortext/v1/documents/' . $kind . '/kind-of', array( 'collection_ids' => array( $first ) ) );
		$this->start();
		$documents = fn(): array => array_filter( $this->files(), static fn( string $path ): bool => str_ends_with( $path, '.md' ) && ! str_starts_with( $path, '.' ), ARRAY_FILTER_USE_KEY );
		$plain     = $documents();
		$says      = function ( bool $repeats, string $when ) use ( $first, $loose, $kind ): void {
			Folder::flush();
			$name = $repeats ? $this->name( $first ) : 'Tareas';
			$this->assertSame( array( $name ), $this->entry( $loose, 'traits' ), $when );
			$this->assertSame( array( $name ), $this->entry( $kind, 'kind_of' ), $when );
			$this->assertStringContainsString( $name, $this->read( 'Tareas/Barrer.md' ), $when );
		};
		$says( false, 'alone' );

		$second = $this->collection( 'Tareas' );
		$says( true, 'a new one' );
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $second, array( 'title' => 'Otras' ) );
		$says( false, 'renamed away' );
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $second, array( 'title' => 'Tareas' ) );
		$says( true, 'renamed to it' );
		$this->ask( 'DELETE', '/wp/v2/crtxt_documents/' . $second );
		$says( false, 'in the trash' );
		wp_untrash_post( $second );
		$says( true, 'back from the trash' );
		wp_delete_post( $second, true );
		$says( false, 'deleted for good' );
		$this->assertSame( $plain, $documents() );

		// A file someone makes with the title of another.
		$this->put( 'Más.md', "---\ntitle: Tareas\nproperties:\n  - {\"name\":\"Estado\",\"type\":\"text\"}\n---\n" );
		$this->ingest( 'Más.md' );
		$says( true, 'one from a file' );
	}

	public function test_a_title_typed_by_hand_means_what_it_did(): void {
		$home = $this->collection( 'Tareas' );
		$work = $this->collection( 'Tareas' );
		$this->field( $work, 'Estado', 'text' );
		$row = $this->row( $work, 'Pintar', array( 'Estado' => 'oficina' ) );
		$this->start();

		// The one it's in already, and the one whose folder it's made in.
		$path = $this->path( $row );
		$this->put( $path, str_replace( array( $this->name( $work ), 'oficina' ), array( 'Tareas', 'casa' ), $this->read( $path ) ) );
		$dir = FolderPaths::stem( $this->path( $work ) );
		$this->put( $dir . '/Lijar.md', "---\ntraits: [Tareas]\nEstado: nuevo\n---\n" );
		$this->ingest( $path, $dir . '/Lijar.md' );

		$this->assertSame( array( $work ), ( new Documents() )->membership_ids( $row ) );
		$this->assertSame( 'casa', $this->value( $row, $work, 'Estado' ) );
		$new = $this->find( 'Lijar' );
		$this->assertSame( array( $work ), ( new Documents() )->membership_ids( $new ) );
		$this->assertSame( 'nuevo', $this->value( $new, $work, 'Estado' ) );
		$this->assertSame( array( $this->name( $work ) ), $this->entry( $new, 'traits' ) );
		$this->assertSame( array(), ( new Documents() )->membership_ids( $home ) );
	}

	public function test_a_file_with_a_uuid_is_not_put_in_the_collection_around_it(): void {
		$home = $this->collection( 'Tareas' );
		$work = $this->collection( 'Tareas' );
		$this->start();
		$this->put( FolderPaths::stem( $this->path( $home ) ) . '/Lijar.md', "---\ntraits: ['" . $this->name( $work ) . "']\n---\n" );
		$this->ingest( FolderPaths::stem( $this->path( $home ) ) . '/Lijar.md' );
		$this->assertSame( array( $work ), ( new Documents() )->membership_ids( $this->find( 'Lijar' ) ) );
	}

	public function test_a_uuid_that_finds_nothing_drops_no_values(): void {
		$work = $this->collection( 'Tareas' );
		$this->field( $work, 'Estado', 'text' );
		$kind = $this->collection( 'Errores' );
		$this->ask( 'PUT', '/cortext/v1/documents/' . $kind . '/kind-of', array( 'collection_ids' => array( $work ) ) );
		$row = $this->row( $work, 'Pintar', array( 'Estado' => 'oficina' ) );
		$this->start();

		$wrong = 'Tareas (11111111-2222-4333-8444-555555555555)';
		$path  = $this->path( $row );
		$this->put( $path, str_replace( '["Tareas"]', '["' . $wrong . '"]', str_replace( 'oficina', 'casa', $this->read( $path ) ), $changed ) );
		$this->assertSame( 1, $changed );
		$this->put( $this->path( $kind ), str_replace( '["Tareas"]', '["' . $wrong . '"]', $this->read( $this->path( $kind ) ), $changed ) );
		$this->assertSame( 1, $changed );
		$this->put( 'Lijar.md', "---\ntraits: ['$wrong']\nEstado: nuevo\n---\n" );
		$this->ingest( $path, $this->path( $kind ), 'Lijar.md' );

		$this->assertSame( array( $work ), ( new Documents() )->membership_ids( $row ) );
		$this->assertSame( 'casa', $this->value( $row, $work, 'Estado' ) );
		$this->assertSame( array( $work ), TraitHierarchy::parents( $kind ) );
		foreach ( array( $row, $this->find( 'Lijar' ) ) as $id ) {
			$this->edit( $id, 'Otro texto.' );
			$this->assertSame( array( $wrong ), $this->entry( $id, 'traits' ) );
			$this->assertNotNull( $this->entry( $id, 'Estado' ) );
		}
	}

	/**
	 * Titles that could be taken for something else.
	 *
	 * @return array<string,array{0:string,1:string}>
	 */
	public static function titles(): array {
		return array(
			'ends in parentheses'          => array( 'Tareas (casa)', 'Tareas (casa)' ),
			'has the name of another'      => array( 'Tareas', 'Tareas (%s)' ),
			'is a UUID'                    => array( 'Tareas', '%s' ),
			'none'                         => array( '', '' ),
			'quotes, slashes and brackets' => array( 'It\'s \\ "a" [b]: #c', 'It\'s \\ "a" [b]: #c' ),
		);
	}

	/**
	 * Any title comes back to its own collection.
	 *
	 * @dataProvider titles
	 *
	 * @param string $first  Title.
	 * @param string $second Title of the other, with the UUID of the first.
	 */
	public function test_titles_that_look_like_something_else( string $first, string $second ): void {
		$one = $this->collection( 'One' );
		$two = $this->collection( 'Two' );
		foreach ( array(
			$one => $first,
			$two => sprintf( $second, $this->uuid( $one ) ),
		) as $id => $title ) {
			wp_update_post(
				array(
					'ID'         => $id,
					'post_title' => wp_slash( $title ),
				)
			);
			// Without a property a file doesn't say it's a collection.
			$this->field( $id, 'State', 'text' );
			$this->join( $this->page( 'In ' . $id, 'Text.' ), $id );
		}
		$this->start();
		$known = $this->known();
		$files = $this->files();
		$this->rebuild();
		$this->assertSame( $known, $this->known() );
		$this->assertSame( $files, $this->files() );
	}

	public function test_a_title_with_parentheses_that_nobody_repeats_stays_as_it_is(): void {
		$id = $this->page( 'Suelta', 'Texto.' );
		$this->join( $id, $this->collection( 'Tareas (casa)' ) );
		$this->start();
		$this->assertSame( array( 'Tareas (casa)' ), $this->entry( $id, 'traits' ) );
	}

	/**
	 * A file read before Cortext wrote it again, whichever way the title
	 * went meanwhile.
	 */
	public function test_a_file_from_before_the_title_changed_keeps_its_values(): void {
		$work  = $this->collection( 'Tareas' );
		$other = $this->collection( 'Ideas' );
		$this->field( $work, 'Estado', 'text' );
		$this->field( $other, 'Estado', 'text' );
		$id = $this->page( 'Doble', 'Texto.' );
		$this->join( $id, $work, $other );
		$this->set( $id, $work, array( 'Estado' => 'una' ) );
		$this->set( $id, $other, array( 'Estado' => 'otra' ) );
		$this->start();

		$path   = $this->path( $id );
		$second = 0;
		foreach ( array( 'repeats', 'stops' ) as $when ) {
			$before = $this->read( $path );
			$this->assertSame( 'repeats' === $when ? 'Tareas' : $this->name( $work ), $this->entry( $id, 'traits' )[1] );
			if ( 'repeats' === $when ) {
				$second = $this->collection( 'Tareas' );
			} else {
				$this->ask( 'DELETE', '/wp/v2/crtxt_documents/' . $second );
			}
			$this->put( $path, $before . "\nMás $when.\n" );
			$this->ingest( $path );
			$this->sync();
			$this->assertSame( array( 'una', 'otra' ), array( $this->value( $id, $work, 'Estado' ), $this->value( $id, $other, 'Estado' ) ), $when );
			$this->assertStringContainsString( "Más $when.", get_post( $id )->post_content );
			$this->assertSame( 2, substr_count( $this->read( $path ), "\nEstado (" ), $when );
			$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		}
	}

	public function test_renaming_one_of_them_leaves_no_line_behind(): void {
		$home = $this->collection( 'Tareas' );
		$work = $this->collection( 'Tareas' );
		$this->field( $home, 'Estado', 'text' );
		$this->field( $work, 'Estado', 'text' );
		$id = $this->page( 'Doble', 'Texto.' );
		$this->join( $id, $home, $work );
		$this->set( $id, $home, array( 'Estado' => 'una' ) );
		$this->set( $id, $work, array( 'Estado' => 'otra' ) );
		$this->start();

		// The file is edited before Cortext gets to it.
		$file = $this->read( $this->path( $id ) );
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $home, array( 'title' => 'Casa' ) );
		$this->put( $this->path( $id ), $file . "\nMás.\n" );
		$this->ingest( $this->path( $id ) );
		$this->sync();
		$this->assertSame( array( 'una', 'otra' ), array( $this->value( $id, $home, 'Estado' ), $this->value( $id, $work, 'Estado' ) ) );
		$this->assertSame( array( 'una', 'otra' ), array( $this->entry( $id, 'Estado (Casa)' ), $this->entry( $id, 'Estado (Tareas)' ) ) );
		$this->assertSame( 2, substr_count( $this->read( $this->path( $id ) ), "\nEstado (" ) );
	}

	public function test_a_hidden_collection_of_the_same_title_is_not_told(): void {
		$owner = (int) wp_insert_user(
			array(
				'user_login' => 'owner-' . wp_generate_password( 6, false ),
				'user_pass'  => wp_generate_password(),
				'role'       => 'author',
			)
		);
		$mine  = $this->collection( 'Tareas' );
		$page  = $this->page( 'Suelta', 'Texto.' );
		$this->join( $page, $mine );
		foreach ( array( $mine, $page ) as $id ) {
			wp_update_post(
				array(
					'ID'          => $id,
					'post_author' => $owner,
				)
			);
		}
		$hidden = $this->collection( 'Tareas' );
		$both   = $this->page( 'Las dos', 'Texto.' );
		$this->join( $both, $mine, $hidden );
		wp_update_post(
			array(
				'ID'          => $both,
				'post_author' => $owner,
			)
		);
		Folder::choose( $this->root, $owner );
		( new FolderSync() )->start( true );
		Folder::flush();

		$this->assertSame( array( 'Tareas' ), $this->entry( $page, 'traits' ) );
		$this->assertSame( array( 'Tareas', $this->uuid( $hidden ) ), $this->entry( $both, 'traits' ) );

		// Until they can open it.
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $hidden, array( 'status' => 'publish' ) );
		Folder::flush();
		$this->assertSame( array( $this->name( $mine ) ), $this->entry( $page, 'traits' ) );
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $hidden, array( 'status' => 'private' ) );
		Folder::flush();
		$this->assertSame( array( 'Tareas' ), $this->entry( $page, 'traits' ) );
	}

	/**
	 * What every document is in and links to, by title and UUID.
	 *
	 * @return array<string,mixed>
	 */
	private function known(): array {
		$uuids = fn( array $ids ): array => array_map( array( $this, 'uuid' ), $ids );
		$known = array();
		foreach ( $this->documents() as $id ) {
			$in     = $uuids( ( new Documents() )->membership_ids( $id ) );
			$values = array();
			foreach ( ( new Documents() )->membership_ids( $id ) as $collection ) {
				foreach ( Document::collection_field_ids( $collection ) as $field ) {
					$values[ $this->uuid( $field ) ] = 'relation' === get_post_meta( $field, 'type', true ) ? $uuids( Relations::relation_values( $id, $field ) ) : get_post_meta( $id, 'field-' . $field, true );
				}
			}
			$fields = array();
			foreach ( Document::is_collection( $id ) ? Document::collection_field_ids( $id ) : array() as $field ) {
				foreach ( array( 'related_collection_id', 'relation_reverse_field_id', 'rollup_relation_field_id', 'rollup_target_field_id' ) as $key ) {
					$to                                      = (int) get_post_meta( $field, $key, true );
					$fields[ $this->uuid( $field ) ][ $key ] = $to > 0 ? $this->uuid( $to ) : '';
				}
				$fields[ $this->uuid( $field ) ]['multiple'] = Relations::relation_is_multiple( $field );
			}
			sort( $in );
			ksort( $values );
			$parent                      = (int) get_post( $id )->post_parent;
			$known[ $this->uuid( $id ) ] = array( get_post( $id )->post_title, $parent > 0 ? $this->uuid( $parent ) : '', DocumentPlacement::is_in_tree( $id ), $in, $values, $uuids( TraitHierarchy::parents( $id ) ), $fields );
		}
		ksort( $known );
		return $known;
	}

	private function uuid( int $id ): string {
		return (string) ( new Identity() )->ensure_post_uuid( $id );
	}

	private function name( int $id ): string {
		return get_post( $id )->post_title . ' (' . $this->uuid( $id ) . ')';
	}

	private function path( int $id ): string {
		return ( new FolderPaths() )->stored( $id );
	}

	/**
	 * An entry of a document's file, or null.
	 *
	 * @param int    $id   Document ID.
	 * @param string $name Entry name.
	 * @return mixed
	 */
	private function entry( int $id, string $name ) {
		return FrontMatter::split( $this->read( $this->path( $id ) ) )[0][ $name ] ?? null;
	}

	/**
	 * A request that has to work.
	 *
	 * @param string              $method HTTP method.
	 * @param string              $route  REST route.
	 * @param array<string,mixed> $params Parameters.
	 * @return array<string,mixed>
	 */
	private function ask( string $method, string $route, array $params = array() ): array {
		$answer = Abilities::dispatch( $method, $route, $params );
		$this->assertIsArray( $answer, is_wp_error( $answer ) ? $answer->get_error_message() : '' );
		return $answer;
	}

	private function join( int $id, int ...$collections ): void {
		$this->ask( 'PATCH', '/cortext/v1/documents/' . $id . '/traits', array( 'add' => $collections ) );
	}

	private function field( int $collection, string $title, string $type, array $settings = array() ): int {
		$id = (int) $this->ask(
			'POST',
			'/cortext/v1/collections/' . $collection . '/fields',
			array(
				'title' => $title,
				'type'  => $type,
			) + $settings
		)['id'];
		( new Document() )->register_field_meta();
		return $id;
	}

	private function field_id( int $collection, string $name ): int {
		foreach ( Document::collection_field_ids( $collection ) as $id ) {
			if ( get_post( $id )->post_title === $name ) {
				return (int) $id;
			}
		}
		$this->fail( $name );
	}

	/**
	 * Gives a document values.
	 *
	 * @param int                 $id         Document ID.
	 * @param int                 $collection Collection the properties are of.
	 * @param array<string,mixed> $values     Values, by property name.
	 */
	private function set( int $id, int $collection, array $values ): void {
		$meta = array();
		foreach ( $values as $name => $value ) {
			$meta[ 'field-' . $this->field_id( $collection, $name ) ] = $value;
		}
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'meta' => $meta ) );
	}

	private function value( int $id, int $collection, string $name ): string {
		return (string) get_post_meta( $id, 'field-' . $this->field_id( $collection, $name ), true );
	}

	private function row( int $collection, string $title, array $values = array() ): int {
		$id = (int) $this->ask(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => $title,
				'status'        => 'private',
				'cortext_trait' => $collection,
				'content'       => self::paragraph( 'Sobre ' . $title . '.' ),
			)
		)['id'];
		if ( array() !== $values ) {
			$this->set( $id, $collection, $values );
		}
		return $id;
	}

	private function find( string $title ): int {
		$found = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
				'fields'      => 'ids',
			)
		);
		$this->assertCount( 1, $found, $title );
		return (int) $found[0];
	}

	private function rebuild(): void {
		wp_cache_flush();
		$log = ( new FolderSync() )->rebuild();
		$this->assertIsArray( $log, is_wp_error( $log ) ? $log->get_error_message() : '' );
		$this->assertSame( array(), array_filter( $log, static fn( string $what ): bool => str_starts_with( $what, 'failed' ) ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		Folder::flush();
		wp_cache_flush();
	}
}
