<?php
/**
 * Files too large to copy: a notice stands where they would go, only in the
 * editor, and their Markdown stays as typed.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

require_once __DIR__ . '/folder-test-case.php';

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderPaths;
use Cortext\PostType\Document;
use Cortext\PostType\Template;

final class Test_Folder_Large_Files extends Folder_Test_Case {

	private const BLOCK = 'cortext/large-file';

	/** Privacy: the page has neither the file's name nor its size, for anyone. */
	public function test_a_published_page_says_nothing_of_it(): void {
		$this->start();
		$this->large( 'secret-castle.png' );
		$this->large( 'secret-ride.mp4' );
		$this->put( 'Lisbon.md', "---\npublished: true\ncover: secret-castle.png\n---\n\nThe view.\n\n![Castle at dusk](secret-castle.png \"From the hill\")\n\n![[secret-ride.mp4]]\n" );
		$this->sync();
		$id = $this->id( 'Lisbon' );
		$this->assertCount( 2, $this->notices( $id ) );

		wp_set_current_user( 0 );
		$GLOBALS['post'] = get_post( $id ); // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- As a theme has it.
		setup_postdata( $GLOBALS['post'] );
		$seen = array(
			apply_filters( 'the_content', get_post( $id )->post_content ),
			get_the_excerpt( $id ),
			apply_filters( 'the_content_feed', apply_filters( 'the_content', get_post( $id )->post_content ), 'rss2' ),
			(string) wp_json_encode( Abilities::dispatch( 'GET', '/wp/v2/crtxt_documents/' . $id ) ),
		);
		wp_reset_postdata();
		unset( $GLOBALS['post'] );
		$this->assertStringContainsString( 'The view.', $seen[0] );
		foreach ( $seen as $one ) {
			$this->assertDoesNotMatchRegularExpression( '/secret|castle|ride|hill|large|\b1\d\d MB|1572|figure/i', $one );
		}
	}

	/** Privacy: nor does someone who can't open the document learn of it. */
	public function test_a_private_document_keeps_it_to_itself(): void {
		$this->start();
		$this->large( 'secret-castle.png' );
		$this->put( 'Lisbon.md', "The view.\n\n![](secret-castle.png)\n" );
		$this->sync();
		$id = $this->id( 'Lisbon' );
		$this->assertCount( 1, $this->notices( $id ) );
		wp_set_current_user( 0 );
		foreach ( array( '/wp/v2/crtxt_documents/' . $id, '/wp/v2/crtxt_documents', '/wp/v2/media' ) as $route ) {
			$this->assertStringNotContainsString( 'castle', (string) wp_json_encode( Abilities::dispatch( 'GET', $route ) ), $route );
		}
	}

	/**
	 * What a file can say, and what the notice stands for.
	 *
	 * @return array<string,array{string,string}>
	 */
	public static function typed(): array {
		return array(
			'plain image'     => array( '![castle.png](castle.png)', 'image' ),
			'everything'      => array( '![The *castle*|400x300](castle.png "From the hill")', 'image' ),
			'settings'        => array( '![Castle](castle.png "Hill")<!-- image {"align":"wide","aspectRatio":"1"} -->', 'image' ),
			'embed'           => array( '![[castle.png]]', 'image' ),
			'embed with size' => array( '![[castle.png|Castle|400]]', 'image' ),
			'HTML'            => array( '<img src="castle.png" width="400" loading="lazy">', 'image' ),
			'video'           => array( '![ride.mp4](ride.mp4 "Down the hill")<!-- video {"loop":true} -->', 'video' ),
			'embedded video'  => array( '![[ride.mp4]]', 'video' ),
			'audio'           => array( '![fado.mp3](fado.mp3)', 'audio' ),
			'PDF'             => array( '![Plan](plan.pdf#height=320)', 'file' ),
			'embedded PDF'    => array( '![[plan.pdf#height=320]]', 'file' ),
			'in a quote'      => array( "> Look:\n>\n> ![[castle.png]]", 'image' ),
		);
	}

	/**
	 * It stays as typed when the document is saved in Cortext.
	 *
	 * @dataProvider typed
	 *
	 * @param string $markdown What's in the file.
	 * @param string $kind     Kind of file.
	 */
	public function test_it_stays_as_typed( string $markdown, string $kind ): void {
		$this->start();
		foreach ( array( 'castle.png', 'ride.mp4', 'fado.mp3', 'plan.pdf' ) as $name ) {
			$this->large( $name );
		}
		$this->put( 'Lisbon.md', "Before.\n\n$markdown\n\nAfter.\n" );
		$this->sync();
		$id      = $this->id( 'Lisbon' );
		$notices = $this->notices( $id );
		$this->assertCount( 1, $notices );
		$this->assertSame( array( $kind, 150 * MB_IN_BYTES ), array( $notices[0]['kind'], $notices[0]['size'] ) );
		$this->assertSame( 0, $this->count_images() );

		$this->add_text( $id );
		$this->assertStringContainsString( "Before.\n\n$markdown\n\nAfter.\n\nMore.\n", $this->read( 'Lisbon.md' ) );

		// Also once the file is gone, before Cortext looks again.
		unlink( $this->root . '/' . $notices[0]['path'] );
		$this->add_text( $id );
		$this->assertStringContainsString( "Before.\n\n$markdown\n\nAfter.\n\nMore.\n\nMore.\n", $this->read( 'Lisbon.md' ) );
	}

	public function test_only_a_file_on_its_own_gets_a_notice(): void {
		$this->start();
		$this->large( 'castle.png' );
		$this->large( 'ride.mp4' );
		$this->bring( 'tram.png' );
		$body = "Look ![[castle.png]] and ![[ride.mp4]] here, or [[ride.mp4]].\n\n- ![[castle.png]]\n\n[The ride](ride.mp4)\n\n[![Castle](castle.png)](https://example.com)\n\n![](castle.png)\n![](tram.png)<!-- gallery {\"columns\":2} -->\n";
		$this->put( 'Lisbon.md', $body );
		$this->sync();
		$id = $this->id( 'Lisbon' );
		$this->assertCount( 1, $this->notices( $id ), 'The one next to the tram.' );
		$this->assertStringContainsString( 'Look ![[castle.png]] and ![[ride.mp4]] here, or [[ride.mp4]].', get_post( $id )->post_content );
		$this->assertStringNotContainsString( 'wp:gallery', get_post( $id )->post_content );
		$this->add_text( $id );
		$this->assertStringContainsString( $body . "\nMore.\n", $this->read( 'Lisbon.md' ) );

		$this->bring( 'castle.png', '', '' );
		$this->sync();
		$this->assertStringContainsString( 'wp:gallery {"columns":2', get_post( $id )->post_content, 'It was one all along.' );
		$this->assertStringContainsString( $body . "\nMore.\n", $this->read( 'Lisbon.md' ) );
	}

	public function test_a_smaller_one_takes_its_place(): void {
		$this->start();
		$this->large( 'castle.png' );
		$this->large( 'ride.mp4' );
		$this->put( 'Lisbon.md', "![Castle](castle.png)\n\n![[ride.mp4]]\n" );
		$this->sync();
		$id = $this->id( 'Lisbon' );
		$this->assertCount( 2, $this->notices( $id ) );
		$this->bring( 'castle.png' );
		$this->bring( 'ride.mp4' );
		$file = $this->read( 'Lisbon.md' );
		$this->sync();
		$this->assertSame( array(), $this->notices( $id ) );
		$this->assertStringContainsString( 'wp:image', get_post( $id )->post_content );
		$this->assertStringContainsString( 'wp:video', get_post( $id )->post_content );
		$this->assertSame( $file, $this->read( 'Lisbon.md' ) );
	}

	/** One that comes later, changes size or goes away. */
	public function test_the_notice_follows_the_file(): void {
		$this->start();
		$this->put( 'Lisbon.md', "![[castle.png]]\n" );
		$this->sync();
		$id = $this->id( 'Lisbon' );
		$this->assertSame( array(), $this->notices( $id ) );
		$this->large( 'castle.png' );
		$this->sync();
		$this->assertCount( 1, $this->notices( $id ) );
		$this->large( 'castle.png', 200 );
		$this->sync();
		$this->assertSame( 200 * MB_IN_BYTES, $this->notices( $id )[0]['size'] );
		$modified = get_post( $id )->post_modified_gmt . get_post( $id )->post_content;
		$this->assertSame( array(), $this->news_after_sync(), 'Nothing to do again.' );
		$this->assertSame( $modified, get_post( $id )->post_modified_gmt . get_post( $id )->post_content );
		unlink( $this->root . '/castle.png' );
		$this->sync();
		$this->assertSame( array(), $this->notices( $id ) );
		$this->assertStringContainsString( '![[castle.png]]', get_post( $id )->post_content );
		$this->assertStringContainsString( '![[castle.png]]', $this->read( 'Lisbon.md' ) );
	}

	public function test_it_still_leads_there_from_somewhere_else(): void {
		$this->start();
		$trips = $this->page( 'Trips', 'All.' );
		Folder::flush();
		$this->large( 'Photos/castle.png' );
		$this->large( 'Photos/ride.mp4' );
		$this->put( 'Lisbon.md', "![Castle|400](Photos/castle.png \"Hill\")<!-- image {\"align\":\"wide\"} -->\n\n![[ride.mp4|Ride]]\n" );
		$this->sync();
		$id = $this->id( 'Lisbon' );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $id, array( 'parent' => $trips ) );
		Folder::flush();
		$path = ( new FolderPaths() )->stored( $id );
		$this->assertSame( 'Trips/Lisbon.md', $path );
		$this->add_text( $id );
		$this->assertStringContainsString( "![Castle|400](../Photos/castle.png \"Hill\")<!-- image {\"align\":\"wide\"} -->\n\n![[ride.mp4|Ride]]\n", $this->read( $path ) );
		$this->sync();
		$this->assertCount( 2, $this->notices( $id ) );
	}

	public function test_a_cover(): void {
		$this->start();
		$this->large( 'castle.png' );
		$this->put( 'Lisbon.md', "---\ncover: castle.png\n---\n\nThe view.\n" );
		$this->sync();
		$id    = $this->id( 'Lisbon' );
		$cover = parse_blocks( get_post( $id )->post_content )[0];
		$this->assertSame( 'cortext/document-cover', $cover['blockName'] );
		$this->assertSame(
			array(
				'path' => 'castle.png',
				'size' => 150 * MB_IN_BYTES,
			),
			$cover['attrs']['tooLarge']
		);
		$this->add_text( $id );
		$this->assertStringContainsString( "\ncover: castle.png\n", $this->read( 'Lisbon.md' ) );
		$this->assertStringEndsWith( "---\n\nThe view.\n\nMore.\n", $this->read( 'Lisbon.md' ) );

		$this->bring( 'castle.png' );
		$this->sync();
		$this->assertGreaterThan( 0, (int) get_post_thumbnail_id( $id ) );
		$this->assertStringNotContainsString( 'tooLarge', get_post( $id )->post_content );
		$this->assertStringEndsWith( "---\n\nThe view.\n\nMore.\n", $this->read( 'Lisbon.md' ) );
	}

	public function test_a_template_and_a_rebuild(): void {
		$books = $this->collection( 'Books' );
		( new \Cortext\Templates() )->create(
			array(
				'kind'          => \Cortext\Templates::KIND_ROW,
				'collection_id' => $books,
				'title'         => 'Novel',
				'content'       => self::paragraph( 'Plot.' ),
			)
		);
		$this->start();
		$this->large( 'castle.png' );
		$file = (string) current( preg_grep( '/Novel\.md$/', array_keys( $this->files() ) ) );
		$this->append( $file, '![[castle.png]]' );
		$this->put( 'Lisbon.md', "![[castle.png]]\n" );
		$this->sync();
		$template = get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
			)
		)[0];
		$this->assertStringContainsString( self::BLOCK, $template->post_content );
		$this->sync();
		$this->assertStringContainsString( '![[castle.png]]', $this->read( $file ) );
		$this->assertStringContainsString( '![[castle.png]]', $this->read( 'Lisbon.md' ) );
	}

	/** What it says of a file comes from the folder, not from outside it. */
	public function test_nothing_outside_the_folder(): void {
		$this->start();
		mkdir( $this->root . '-away' );
		$this->large( '../' . basename( $this->root ) . '-away/secret.png' );
		symlink( $this->root . '-away/secret.png', $this->root . '/link.png' );
		$this->large( '.hidden/other.png' );
		$this->put( 'Lisbon.md', '![](../' . basename( $this->root ) . "-away/secret.png)\n\n![](link.png)\n\n![](.hidden/other.png)\n\n![[other.png]]\n" );
		$this->sync();
		$this->assertSame( array(), $this->notices( $this->id( 'Lisbon' ) ) );
	}

	private function large( string $path, int $megabytes = 150 ): void {
		if ( ! is_dir( dirname( $this->root . '/' . $path ) ) ) {
			mkdir( dirname( $this->root . '/' . $path ), 0777, true );
		}
		$file = fopen( $this->root . '/' . $path, 'c' );
		ftruncate( $file, $megabytes * MB_IN_BYTES );
		fclose( $file );
		touch( $this->root . '/' . $path, time() - 60 );
		clearstatcache();
	}

	private function add_text( int $id ): void {
		$this->set_content( $id, get_post( $id )->post_content . "\n\n" . self::paragraph( 'More.' ) );
	}

	private function id( string $title ): int {
		return (int) get_posts(
			array(
				'post_type'   => Document::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
				'fields'      => 'ids',
			)
		)[0];
	}

	/**
	 * The attributes of a document's notices.
	 *
	 * @param int $id Document ID.
	 * @return array<int,array<string,mixed>>
	 */
	private function notices( int $id ): array {
		clean_post_cache( $id );
		$found = array();
		$visit = static function ( array $blocks ) use ( &$visit, &$found ): void {
			foreach ( $blocks as $block ) {
				if ( self::BLOCK === $block['blockName'] ) {
					$found[] = $block['attrs'];
				}
				$visit( $block['innerBlocks'] );
			}
		};
		$visit( parse_blocks( get_post( $id )->post_content ) );
		return $found;
	}

	/**
	 * Files a sync reads again when nothing changed.
	 *
	 * @return string[]
	 */
	private function news_after_sync(): array {
		$again = array();
		foreach ( \Cortext\Markdown\FolderFiles::news() as $item ) {
			array_push( $again, ...array_filter( ( new \Cortext\Markdown\FolderSync() )->attachment_changed( $item ) ) );
		}
		return $again;
	}
}
