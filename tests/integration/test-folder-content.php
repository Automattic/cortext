<?php
/**
 * What a rebuild has to bring back: nothing a document holds may be lost, or
 * end up pointing at another document.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Documents;
use Cortext\Markdown\FolderSync;
use Cortext\PostType\ArchiveCascade;
use Cortext\PostType\Document;

final class Test_Folder_Content extends Folder_Test_Case {

	public function test_pages_inside_an_archived_page_keep_their_text(): void {
		$outer = $this->page( 'Outer', 'Outer text.' );
		$inner = $this->page( 'Inner', 'Inner text.', $outer );
		$this->page( 'Deep', 'Deep text.', $inner );
		$public = $this->page( 'Public', 'Public text.', $outer );
		wp_update_post(
			array(
				'ID'          => $public,
				'post_status' => 'publish',
			)
		);
		$this->ask( 'POST', '/cortext/v1/documents/' . $outer . '/archive' );
		$this->start();

		$this->rebuild();
		foreach ( array( 'Outer', 'Inner', 'Deep', 'Public' ) as $title ) {
			$post = $this->find( $title );
			$this->assertStringContainsString( $title . ' text.', $post->post_content );
			$this->assertSame( Documents::STATUS_ARCHIVED, $post->post_status, $title );
		}

		$this->ask( 'POST', '/cortext/v1/documents/' . $this->find( 'Outer' )->ID . '/unarchive' );
		$this->assertSame( array( 'private', 'private', 'private', 'publish' ), array_map( fn( string $title ): string => $this->find( $title )->post_status, array( 'Outer', 'Inner', 'Deep', 'Public' ) ) );
	}

	public function test_rows_of_an_archived_collection_keep_what_they_hold(): void {
		$books   = $this->collection( 'Books' );
		$classic = $this->collection( 'Classics' );
		$year    = $this->field( $books, 'Year', 'number' );
		$era     = $this->field( $classic, 'Era', 'text' );
		$emma    = $this->row( $books, 'Emma', array( 'field-' . $year => 1815 ) );
		$this->ask( 'PATCH', '/cortext/v1/documents/' . $emma . '/traits', array( 'add' => array( $classic ) ) );
		$this->ask( 'POST', '/wp/v2/crtxt_documents/' . $emma, array( 'meta' => array( 'field-' . $era => 'Regency' ) ) );
		$this->ask( 'POST', '/cortext/v1/documents/' . $books . '/archive' );
		$this->ask( 'POST', '/cortext/v1/documents/' . $classic . '/archive' );
		$this->start();
		$this->assertStringContainsString( 'archived: true', $this->read( 'Books/Emma.md' ) );

		$this->rebuild();
		$emma = $this->find( 'Emma' );
		$this->assertSame( Documents::STATUS_ARCHIVED, $emma->post_status );
		$this->assertStringContainsString( 'About Emma.', $emma->post_content );
		$this->assertEquals( 1815, get_post_meta( $emma->ID, 'field-' . $this->field_of( 'Books', 'Year' ), true ) );
		$this->assertSame( 'Regency', get_post_meta( $emma->ID, 'field-' . $this->field_of( 'Classics', 'Era' ), true ) );
	}

	public function test_an_archived_documents_file_can_be_edited(): void {
		$outer = $this->page( 'Outer', 'Outer text.' );
		$inner = $this->page( 'Inner', 'Inner text.', $outer );
		$this->ask( 'POST', '/cortext/v1/documents/' . $outer . '/archive' );
		$this->start();

		$this->append( 'Outer/Inner.md', 'Edited outside.' );
		$this->sync();
		$this->assertStringContainsString( 'Edited outside.', get_post( $inner )->post_content );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $inner ) );
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $outer ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );

		// In the app it still has to be unarchived first.
		$this->assertInstanceOf( \WP_Error::class, Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $inner, array( 'title' => 'No' ) ) );
	}

	public function test_what_an_archived_file_says_of_its_status_is_what_it_goes_back_to(): void {
		$outer = $this->page( 'Outer', 'Outer text.' );
		$inner = $this->page( 'Inner', 'Inner text.', $outer );
		$this->ask( 'POST', '/cortext/v1/documents/' . $outer . '/archive' );
		$this->start();

		$file = $this->read( 'Outer/Inner.md' );
		file_put_contents( $this->root . '/Outer/Inner.md', str_replace( 'archived: true', "archived: true\npublished: true", $file ) );
		$this->sync();
		$this->assertSame( 'publish', get_post_meta( $inner, ArchiveCascade::STATUS_META, true ) );

		// It can't come out while the page it's in stays archived: someone decides.
		file_put_contents( $this->root . '/Outer/Inner.md', str_replace( "archived: true\n", '', $this->read( 'Outer/Inner.md' ) ) );
		$this->sync();
		$this->assertSame( Documents::STATUS_ARCHIVED, get_post_status( $inner ) );
		$this->assertCount( 1, ( new FolderSync() )->conflicts() );
		$this->assertStringNotContainsString( 'archived: true', $this->read( 'Outer/Inner.md' ) );

		file_put_contents( $this->root . '/Outer.md', str_replace( "archived: true\n", '', $this->read( 'Outer.md' ) ) );
		$this->sync();
		$this->assertSame( 'private', get_post_status( $outer ) );
		$this->assertSame( 'publish', get_post_status( $inner ) );
	}

	public function test_drafts_and_scheduled_documents_stay_as_they_were(): void {
		$outer = $this->page( 'Outer', 'Outer text.' );
		$later = gmdate( 'Y-m-d H:i:s', time() + WEEK_IN_SECONDS );
		foreach (
			array(
				'Draft'     => 'draft',
				'Scheduled' => 'future',
				'Public'    => 'publish',
			) as $title => $status
		) {
			$id = $this->page( $title, $title . ' text.', $outer );
			wp_update_post(
				array(
					'ID'            => $id,
					'post_status'   => $status,
					'edit_date'     => true,
					'post_date'     => 'future' === $status ? get_date_from_gmt( $later ) : get_post( $id )->post_date,
					'post_date_gmt' => 'future' === $status ? $later : get_post( $id )->post_date_gmt,
				)
			);
			$this->assertSame( $status, get_post_status( $id ) );
		}
		$made = $this->find( 'Draft' )->post_date_gmt;
		$this->start();

		// An edit outside doesn't change it either.
		$this->append( 'Outer/Scheduled.md', 'Edited outside.' );
		$this->sync();
		$this->assertSame( 'future', $this->find( 'Scheduled' )->post_status );

		$this->rebuild();
		$this->assertSame( array( 'draft', 'future', 'publish' ), array_map( fn( string $title ): string => $this->find( $title )->post_status, array( 'Draft', 'Scheduled', 'Public' ) ) );
		$this->assertSame( $later, $this->find( 'Scheduled' )->post_date_gmt );
		$this->assertSame( $made, $this->find( 'Draft' )->post_date_gmt );
		$this->assertStringContainsString( 'Draft text.', $this->find( 'Draft' )->post_content );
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

	private function rebuild( bool $force = false ): void {
		wp_cache_flush();
		$log = ( new FolderSync() )->rebuild( $force );
		$this->assertIsArray( $log, is_wp_error( $log ) ? $log->get_error_message() : '' );
		$this->assertSame( array(), array_filter( $log, static fn( string $what ): bool => str_starts_with( $what, 'failed' ) ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		wp_cache_flush();
	}

	private function field( int $collection, string $title, string $type ): int {
		$id = (int) $this->ask(
			'POST',
			'/cortext/v1/collections/' . $collection . '/fields',
			array(
				'title' => $title,
				'type'  => $type,
			)
		)['id'];
		( new Document() )->register_field_meta();
		return $id;
	}

	private function row( int $collection, string $title, array $meta = array() ): int {
		return (int) $this->ask(
			'POST',
			'/wp/v2/crtxt_documents',
			array(
				'title'         => $title,
				'status'        => 'private',
				'cortext_trait' => $collection,
				'content'       => self::paragraph( 'About ' . $title . '.' ),
				'meta'          => $meta,
			)
		)['id'];
	}

	private function find( string $title ): \WP_Post {
		$found = get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
				'numberposts' => 1,
			)
		);
		$this->assertCount( 1, $found, $title );
		return $found[0];
	}

	private function field_of( string $collection, string $name ): int {
		foreach ( Document::collection_field_ids( $this->find( $collection )->ID ) as $id ) {
			if ( get_post( $id )->post_title === $name ) {
				return (int) $id;
			}
		}
		$this->fail( $name );
	}
}
