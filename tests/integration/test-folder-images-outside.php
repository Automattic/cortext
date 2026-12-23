<?php
/**
 * Integration tests for what happens to images outside Cortext: added,
 * edited, renamed, moved or deleted in the folder by another app.
 *
 * @package Cortext
 */

declare( strict_types=1 );

namespace Cortext\Tests\Integration;

// phpcs:disable WordPress.WP.AlternativeFunctions -- Tests work on a real temporary folder.

use Cortext\Abilities\Abilities;
use Cortext\Markdown\Folder;
use Cortext\Markdown\FolderPaths;
use Cortext\Markdown\FolderSync;
use Cortext\Markdown\FolderWork;
use Cortext\PostType\DocumentIdentity;
use Cortext\PostType\Template;

final class Test_Folder_Images_Outside extends Folder_Test_Case {

	protected function setUp(): void {
		parent::setUp();
		require_once ABSPATH . 'wp-admin/includes/image.php';
	}

	/**
	 * Images embedded the way Obsidian does, with the width and the text
	 * the block gets.
	 *
	 * @return array<string,array{0:string,1:string,2:string}>
	 */
	public static function embeds(): array {
		return array(
			'as pasted'                => array( '![[Pasted image 20261223150548.png]]', '', '' ),
			'a width'                  => array( '![[Pasted image 20261223150548.png|300]]', '300px', '' ),
			'both sizes'               => array( '![[Pasted image 20261223150548.png|300x200]]', '300px', '' ),
			'a text'                   => array( '![[Pasted image 20261223150548.png|A tram|300]]', '300px', 'A tram' ),
			'only a text'              => array( '![[Pasted image 20261223150548.png|A tram]]', '', 'A tram' ),
			'in a folder, by its name' => array( '![[deep.png]]', '', '' ),
			'by the end of its path'   => array( '![[b/deep.png]]', '', '' ),
			'by its path'              => array( '![[a/b/deep.png]]', '', '' ),
			'from the file'            => array( '![[../a/b/deep.png]]', '', '' ),
			'in other letter case'     => array( '![[DEEP.png]]', '', '' ),
			'two spaces'               => array( '![[a/b/two  spaces.png]]', '', '' ),
			'in Markdown, by its name' => array( '![x](deep.png)', '', 'x' ),
		);
	}

	/**
	 * It shows as an image, and an edit elsewhere leaves it as typed.
	 *
	 * @dataProvider embeds
	 *
	 * @param string $typed As typed.
	 * @param string $width Width of the block.
	 * @param string $alt   Alternative text.
	 */
	public function test_an_embedded_image_shows_and_stays_as_typed( string $typed, string $width, string $alt ): void {
		$this->put( 'Pasted image 20261223150548.png', self::png( 50, 40 ) );
		$this->put( 'a/b/deep.png', self::png( 60, 40 ) );
		$this->put( 'a/b/two  spaces.png', self::png( 70, 40 ) );
		$text = "$typed\n\nIn text $typed too.\n\n- $typed\n\n| A |\n| --- |\n| " . str_replace( '|', '\|', $typed ) . " |\n";
		$this->put( 'Trips/Lisbon.md', "First.\n\n" . $text );
		$this->start();

		$id      = ( new FolderPaths() )->document( 'Trips/Lisbon.md' );
		$content = get_post( $id )->post_content;
		$this->assertSame( 4, substr_count( $content, 'wp-image-' ), $content );
		$this->assertStringNotContainsString( '![', (string) preg_replace( '/<!--.*?-->/s', '', $content ) );
		$this->assertStringContainsString( ' alt="' . $alt . '"', $content );
		if ( '' !== $width ) {
			$this->assertStringContainsString( '"width":"' . $width . '"', $content );
		}
		$this->assertSame( 1, $this->count_images() );

		$this->set_content( $id, str_replace( 'First.', 'Changed.', $content ) );
		$file = $this->read( 'Trips/Lisbon.md' );
		$this->assertStringContainsString( "Changed.\n\n$typed\n\nIn text $typed too.\n\n- $typed\n", $file );
		$this->assertStringContainsString( '| ' . str_replace( '|', '\|', $typed ) . ' |', $file );
		$this->assertStringNotContainsString( '```', $file );
	}

	public function test_an_embed_finds_the_image_obsidian_would(): void {
		$this->put( 'same.png', self::png( 50, 40 ) );
		$this->put( 'Trips/same.png', self::png( 60, 40 ) );
		$this->put( 'Trips/Lisbon.md', "![[same.png]]\n\n![[./same.png]]\n\n![Markdown](same.png)\n" );
		$this->start();

		preg_match_all( '/width="?\d|wp-image-(\d+)/', get_post( ( new FolderPaths() )->document( 'Trips/Lisbon.md' ) )->post_content, $found );
		$widths = array_map( static fn( string $id ): int => (int) wp_get_attachment_metadata( (int) $id )['width'], $found[1] );
		$this->assertSame( array( 50, 60, 60 ), $widths );
	}

	public function test_an_embed_changed_in_cortext_says_so_and_others_stay_as_text(): void {
		$this->put( 'photo.png', self::png( 50, 40 ) );
		$this->put( 'Trip.md', "![[photo.png|300]]\n\n![[gone.png]]\n\n![[Plan.pdf]]\n\n![[Other]]\n" );
		$this->start();
		$id      = $this->documents()[0];
		$content = get_post( $id )->post_content;
		$this->assertSame( 1, substr_count( $content, '<img' ) );

		// Typed in Cortext it's text, and the file has it as typed.
		$this->set_content( $id, str_replace( '300px', '200px', $content ) . self::paragraph( 'Typed ![[photo.png]] here.' ) );
		$this->assertStringContainsString( "![|200](photo.png)\n\n![[gone.png]]\n\n![[Plan.pdf]]\n\n![[Other]]\n\nTyped ![[photo.png]] here.\n", $this->read( 'Trip.md' ) );
	}

	public function test_an_image_added_after_its_document_shows_once_it_is_there(): void {
		$this->start();
		$text = "---\ncover: cover.png\n---\n\nHello.\n\n![[Pasted image 1.png]]\n";
		$this->put( 'Trip.md', $text );
		$this->put( '.templates/Daily.md', "![[Pasted image 1.png]]\n" );
		$this->tell( 'Trip.md', '.templates/Daily.md' );
		$id = $this->documents()[0];
		$this->assertStringNotContainsString( '<img', get_post( $id )->post_content );

		// First half of it, as a sync app may leave it.
		$png = self::png( 300, 200 );
		$this->put( 'Pasted image 1.png', substr( $png, 0, (int) ( strlen( $png ) / 2 ) ) );
		$this->put( 'cover.png', '' );
		$this->tell( 'Pasted image 1.png', 'cover.png' );
		$this->assertSame( 0, $this->count_images() );

		$this->put( 'Pasted image 1.png', $png );
		$this->put( 'cover.png', self::png( 60, 40 ) );
		$told = $this->tell( 'Pasted image 1.png', 'cover.png' );
		$this->assertStringContainsString( 'wp-image-', get_post( $id )->post_content );
		$this->assertGreaterThan( 0, (int) get_post_thumbnail_id( $id ) );
		$this->assertSame( array( $id ), $told['documents'] );
		$this->assertStringEndsWith( "Hello.\n\n![[Pasted image 1.png]]\n", $this->read( 'Trip.md' ) );
		$this->assertStringContainsString( 'wp-image-', $this->template( 'Daily' )->post_content );
		$this->assertStringEndsWith( "![[Pasted image 1.png]]\n", $this->read( '.templates/Daily.md' ) );
		$this->assertSame( 2, $this->count_images() );

		// Edited in Cortext since: nothing left to wait for.
		$revision = FolderSync::revision( $id );
		$this->put( 'other.png', self::png( 20, 20 ) );
		$this->tell( 'other.png' );
		$this->sync();
		$this->assertSame( $revision, FolderSync::revision( $id ) );
	}

	public function test_an_edited_image_shows_its_new_look_everywhere(): void {
		$image = $this->image( 'tram.png', 1200, 900 );
		$one   = $this->with( 'One', self::large_block() . self::paragraph( 'In text <img class="wp-image-{id}" src="{medium}" alt="Tram"> too.' ), $image );
		$two   = $this->page( 'Two', 'Cover.' );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $two, array( 'featured_media' => $image ) );
		$plan = ( new \Cortext\Templates() )->create(
			array(
				'kind'    => \Cortext\Templates::KIND_PAGE,
				'title'   => 'Plan',
				'content' => self::block( $image ),
			)
		);
		$this->assertIsArray( $plan );
		$this->start();
		$files = $this->files();
		$old   = get_post( $one )->post_content;
		$url   = wp_get_attachment_url( $image );

		$png = self::png( 1200, 900, 0xFF0000 );
		$this->put( 'attachments/tram.png', $png );
		$told = $this->tell( 'attachments/tram.png' );

		$new = wp_get_attachment_url( $image );
		$this->assertNotSame( $url, $new );
		$this->assertSame( $png, file_get_contents( get_attached_file( $image ) ) );
		$content = get_post( $one )->post_content;
		$this->assertStringNotContainsString( '/tram.png', $content );
		$this->assertStringNotContainsString( '/tram-1024x768.png', $content );
		$this->assertStringContainsString( wp_get_attachment_image_url( $image, 'medium' ), $content );
		$this->assertStringContainsString( $new, $this->template( 'Plan' )->post_content );
		$this->assertFileExists( str_replace( basename( $new ), basename( (string) wp_get_attachment_image_url( $image, 'medium' ) ), get_attached_file( $image ) ) );
		$this->assertSame( array( $image ), $told['images'] );
		$this->assertContains( $one, $told['looks'] );
		$this->assertSame( array(), $told['documents'] );
		$this->assertSame( 0, FolderSync::revision( $one ) );

		// The files say the same as before.
		$files['attachments/tram.png'] = $png;
		$this->assertSame( $files, $this->files() );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );

		// An editor that still had the old look saves it.
		$this->set_content( $one, str_replace( 'too.', 'too, edited.', $old ) );
		$this->assertStringNotContainsString( '/tram-1024x768.png', get_post( $one )->post_content );
		$this->assertStringContainsString( 'too, edited.', $this->read( 'One.md' ) );
		$this->assertStringNotContainsString( 'example.org', $this->read( 'One.md' ) );

		$this->sync();
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertSame( $png, $this->read( 'attachments/tram.png' ) );
		$this->assertSame( 1, $this->count_images() );

		// Smaller now: some sizes are others, or gone.
		$this->put( 'attachments/tram.png', self::png( 900, 500 ) );
		$this->tell( 'attachments/tram.png' );
		$content = get_post( $one )->post_content;
		$this->assertStringContainsString( 'src="' . wp_get_attachment_url( $image ) . '"', $content );
		$this->assertStringContainsString( 'src="' . wp_get_attachment_image_url( $image, 'medium' ) . '"', $content );
		$this->sync();
		$this->assertStringContainsString( '![Tram](attachments/tram.png)', $this->read( 'One.md' ) );
		$this->assertStringContainsString( 'tram.png#300x167', $this->read( 'One.md' ) );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_old_looks_go_once_nothing_shows_them_and_with_their_image(): void {
		$image = $this->image( 'tram.png', 1200, 900 );
		$id    = $this->with( 'One', self::large_block(), $image );
		$this->start();
		$dir = dirname( (string) get_attached_file( $image ) );
		$this->put( 'attachments/tram.png', self::png( 1000, 500 ) );
		$this->tell( 'attachments/tram.png' );
		$this->assertFileExists( $dir . '/tram.png' );
		$this->assertFileExists( $dir . '/tram-1024x768.png' );

		// A version of the document has it still.
		wp_save_post_revision( $id );
		$revision = (int) array_key_first( wp_get_post_revisions( $id ) );
		$GLOBALS['wpdb']->update( $GLOBALS['wpdb']->posts, array( 'post_content' => '<img src="' . str_replace( basename( (string) get_attached_file( $image ) ), 'tram-1024x768.png', (string) wp_get_attachment_url( $image ) ) . '"/>' ), array( 'ID' => $revision ) );
		$this->sync();
		$this->assertFileExists( $dir . '/tram-1024x768.png' );
		$this->assertFileDoesNotExist( $dir . '/tram.png' );

		$this->put( 'attachments/tram.png', self::png( 900, 500 ) );
		$this->sync();
		$this->edit( $id, 'No image.' );
		wp_delete_attachment( $image, true );
		$this->assertSame( array(), glob( $dir . '/tram*' ) );
	}

	public function test_an_image_and_its_document_edited_together_is_no_conflict(): void {
		$image = $this->image( 'tram.png' );
		$id    = $this->with( 'Trip', self::block(), $image );
		$this->start();
		$png = self::png( 80, 50 );
		$this->put( 'attachments/tram.png', $png );
		$this->append( 'Trip.md', 'Edited outside.' );
		$this->sync();

		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
		$this->assertStringContainsString( 'Edited outside.', get_post( $id )->post_content );
		$this->assertStringContainsString( wp_get_attachment_url( $image ), get_post( $id )->post_content );
		$this->assertSame( $png, file_get_contents( get_attached_file( $image ) ) );
	}

	/**
	 * What a file can hold halfway through a save, or by mistake.
	 *
	 * @return array<string,array{0:string}>
	 */
	public static function broken(): array {
		$png = self::png( 300, 200 );
		return array(
			'nothing'            => array( '' ),
			'half of it'         => array( substr( $png, 0, (int) ( strlen( $png ) / 2 ) ) ),
			'all but the end'    => array( substr( $png, 0, -6 ) ),
			'room for all of it' => array( substr( $png, 0, 60 ) . str_repeat( "\0", strlen( $png ) - 60 ) ),
			'something else'     => array( '<script>alert( 1 )</script>' ),
		);
	}

	/**
	 * Cortext keeps its copy, and doesn't touch the file.
	 *
	 * @dataProvider broken
	 *
	 * @param string $contents What the file has.
	 */
	public function test_a_broken_image_never_replaces_a_good_one( string $contents ): void {
		$image = $this->image( 'tram.png' );
		$id    = $this->with( 'Trip', self::block(), $image );
		$this->start();
		$url  = wp_get_attachment_url( $image );
		$good = file_get_contents( get_attached_file( $image ) );
		$file = $this->read( 'Trip.md' );

		$this->put( 'attachments/tram.png', $contents );
		$this->tell( 'attachments/tram.png' );
		$this->append( 'Trip.md', 'More.' );
		$this->sync();
		$this->assertSame( $url, wp_get_attachment_url( $image ) );
		$this->assertSame( $good, file_get_contents( get_attached_file( $image ) ) );
		$this->assertStringContainsString( 'wp-image-' . $image, get_post( $id )->post_content );
		$this->assertSame( $contents, $this->read( 'attachments/tram.png' ) );
		$this->assertStringStartsWith( $file, $this->read( 'Trip.md' ) );

		$png = self::png( 300, 200 );
		$this->put( 'attachments/tram.png', $png );
		$this->tell( 'attachments/tram.png' );
		$this->assertSame( $png, file_get_contents( get_attached_file( $image ) ) );
		$this->assertSame( 1, $this->count_images() );
	}

	public function test_a_renamed_image_is_recognized_and_the_old_name_does_not_come_back(): void {
		$image = $this->image( 'tram.png' );
		$id    = $this->with( 'Trip', self::block(), $image );
		$cover = $this->page( 'Cover', 'Only.' );
		foreach ( array( $id, $cover ) as $document ) {
			Abilities::dispatch(
				'POST',
				'/wp/v2/crtxt_documents/' . $document,
				array(
					'featured_media' => $image,
					'meta'           => array( DocumentIdentity::META_KEY => '{"type":"image","id":' . $image . '}' ),
				)
			);
		}
		$this->start();
		rename( $this->root . '/attachments/tram.png', $this->root . '/yellow tram.png' );
		$this->tell( 'attachments/tram.png', 'yellow tram.png' );
		$this->assertSame( array(), $this->attachments() );

		// The one Obsidian won't change is right at once.
		$this->assertStringContainsString( "\ncover: yellow tram.png\n", $this->read( 'Cover.md' ) );
		$this->assertStringContainsString( '"file":"yellow tram.png"', $this->read( 'Cover.md' ) );

		// It changes the links in the text of the other, and nothing else.
		$this->put( 'Trip.md', str_replace( '](attachments/tram.png)', '](yellow%20tram.png)', $this->read( 'Trip.md' ) ) );
		$this->tell( 'Trip.md' );
		$this->assertSame( $image, (int) get_post_thumbnail_id( $id ) );
		$this->assertStringContainsString( ':' . $image . '}', get_post_meta( $id, DocumentIdentity::META_KEY, true ) );

		$this->sync();
		$file = $this->read( 'Trip.md' );
		$this->assertStringContainsString( "\ncover: yellow tram.png\n", $file );
		$this->assertStringContainsString( '"file":"yellow tram.png"', $file );
		$this->assertStringContainsString( '![Tram](yellow%20tram.png)', $file );
		$this->assertSame( array(), $this->attachments() );
		$this->assertSame( 1, $this->count_images() );
		$this->assertSame( array(), ( new FolderSync() )->conflicts() );
	}

	public function test_an_image_renamed_without_its_links_keeps_its_embeds(): void {
		$this->put( 'photo.png', self::png( 50, 40 ) );
		$this->put( 'Trip.md', "First.\n\n![[photo.png|30]]\n\n![Desk](<photo.png>)\n" );
		$this->start();
		$id = $this->documents()[0];
		wp_mkdir_p( $this->root . '/Pictures' );
		rename( $this->root . '/photo.png', $this->root . '/Pictures/desk.png' );
		$this->sync();
		$this->sync();

		$this->assertStringEndsWith( "First.\n\n![[desk.png|30]]\n\n![Desk](Pictures/desk.png)\n", $this->read( 'Trip.md' ) );
		$this->assertSame( 2, substr_count( get_post( $id )->post_content, 'wp-image-' ) );
		$this->assertFileDoesNotExist( $this->root . '/photo.png' );
		$this->assertSame( 1, $this->count_images() );
	}

	public function test_a_document_saved_before_the_rename_is_known_does_not_bring_the_old_name_back(): void {
		$image = $this->image( 'tram.png' );
		$id    = $this->with( 'Trip', self::paragraph( 'One.' ) . self::block(), $image );
		$this->start();
		rename( $this->root . '/attachments', $this->root . '/Media' );
		$this->set_content( $id, str_replace( 'One.', 'Two.', get_post( $id )->post_content ) );

		$this->assertStringContainsString( "Two.\n\n![Tram](Media/tram.png)", $this->read( 'Trip.md' ) );
		$this->assertSame( array(), $this->attachments() );
	}

	public function test_a_folder_of_images_that_moves_is_followed(): void {
		$one = $this->image( 'one.png' );
		$two = $this->image( 'two.png', 50, 30 );
		$this->with( 'One', self::block(), $one );
		$this->with( 'Two', self::block(), $two );
		$this->start();
		rename( $this->root . '/attachments', $this->root . '/Media' );
		$this->tell( 'attachments', 'Media' );
		$this->sync();

		$this->assertSame( array(), $this->attachments() );
		$this->assertStringContainsString( '![Tram](Media/one.png)', $this->read( 'One.md' ) );
		$this->assertStringContainsString( '![Tram](Media/two.png)', $this->read( 'Two.md' ) );
		$this->assertSame( 2, $this->count_images() );
	}

	public function test_a_copy_edited_on_its_own_is_another_image(): void {
		$image = $this->image( 'tram.png' );
		$one   = $this->with( 'One', self::block(), $image );
		$this->put( 'copy.png', (string) file_get_contents( get_attached_file( $image ) ) );
		$this->put( 'Two.md', "![[copy.png]]\n" );
		$this->start();
		$two = ( new FolderPaths() )->document( 'Two.md' );
		$this->assertSame( 1, $this->count_images() );
		$url = wp_get_attachment_url( $image );

		$png = self::png( 90, 30 );
		$this->put( 'copy.png', $png );
		$this->tell( 'copy.png' );

		$this->assertSame( $url, wp_get_attachment_url( $image ) );
		$this->assertStringContainsString( $url, get_post( $one )->post_content );
		$this->assertStringNotContainsString( $url, get_post( $two )->post_content );
		preg_match( '/wp-image-(\d+)/', get_post( $two )->post_content, $found );
		$this->assertSame( $png, file_get_contents( get_attached_file( (int) $found[1] ) ) );
		$this->sync();
		$this->assertStringEndsWith( "![[copy.png]]\n", $this->read( 'Two.md' ) );
		$this->assertStringContainsString( '![Tram](attachments/tram.png)', $this->read( 'One.md' ) );
	}

	public function test_an_image_a_document_shows_stays_in_the_media_library(): void {
		$image = $this->image( 'tram.png' );
		$id    = $this->with( 'Trip', self::paragraph( 'One.' ) . self::block(), $image );
		$cover = $this->page( 'Cover', 'Only.' );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $cover, array( 'featured_media' => $image ) );
		$this->start();

		$this->assertWPError( Abilities::dispatch( 'DELETE', '/wp/v2/media/' . $image, array( 'force' => true ) ) );
		$this->assertFileExists( (string) get_attached_file( $image ) );
		$this->set_content( $id, str_replace( 'One.', 'Two.', get_post( $id )->post_content ) );
		$this->assertStringContainsString( "Two.\n\n![Tram](attachments/tram.png)", $this->read( 'Trip.md' ) );
		$this->assertStringContainsString( "\ncover: attachments/tram.png\n", $this->read( 'Cover.md' ) );

		$this->edit( $id, 'No image.' );
		$this->assertFalse( wp_delete_attachment( $image, true ) );
		wp_delete_post( $cover, true );
		$this->assertInstanceOf( \WP_Post::class, wp_delete_attachment( $image, true ) );
		$this->assertSame( array(), $this->attachments() );
	}

	/** Neither a new name nor an edit gets an image past who may open it. */
	public function test_an_image_changed_outside_still_goes_when_its_document_does(): void {
		$owner = (int) wp_insert_user(
			array(
				'user_login' => 'owner-' . wp_generate_password( 6, false ),
				'user_pass'  => wp_generate_password(),
				'role'       => 'author',
			)
		);
		$open  = $this->page( 'Open', 'All.' );
		$one   = $this->image( 'one.png', 40, 30, $open );
		$two   = $this->image( 'two.png', 60, 40, $open );
		$this->set_content( $open, self::block( $one ) . self::block( $two ) );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $open, array( 'status' => 'publish' ) );
		wp_set_current_user( $owner );
		Folder::choose( $this->root, $owner );
		( new FolderSync() )->start( true );
		Folder::flush();
		$this->assertSame( array( 'attachments/one.png', 'attachments/two.png' ), $this->attachments() );
		$was = file_get_contents( (string) get_attached_file( $two ) );

		rename( $this->root . '/attachments/one.png', $this->root . '/renamed.png' );
		$this->put( 'attachments/two.png', self::png( 90, 90 ) );
		$this->sync();
		// Someone else's image isn't the folder owner's to change.
		$this->assertSame( $was, file_get_contents( (string) get_attached_file( $two ) ) );

		wp_set_current_user( 1 );
		Abilities::dispatch( 'POST', '/wp/v2/crtxt_documents/' . $open, array( 'status' => 'private' ) );
		Folder::flush();
		$this->assertSame( array(), $this->attachments() );
		$this->assertFileDoesNotExist( $this->root . '/renamed.png' );
		$this->assertFileExists( $this->root . '/.trash/attachments/two.png' );

		// Nor does its former name give it away.
		$this->put( 'New.md', "![x](attachments/one.png)\n\n![[one.png]]\n" );
		wp_set_current_user( $owner );
		$this->ingest( 'New.md' );
		$this->assertStringNotContainsString( 'uploads', get_post( ( new FolderPaths() )->document( 'New.md' ) )->post_content );
		require_once ABSPATH . 'wp-admin/includes/user.php';
		wp_delete_user( $owner, 1 );
	}

	/**
	 * Has Cortext told about changed paths, as the desktop app does, until
	 * there's nothing left.
	 *
	 * @param string ...$paths Paths in the folder.
	 * @return array{documents:int[],looks:int[],images:int[]}
	 */
	private function tell( string ...$paths ): array {
		$told   = array_fill_keys( array( 'documents', 'looks', 'images' ), array() );
		$answer = Abilities::dispatch( 'POST', '/cortext/v1/folder/changes', array( 'paths' => $paths ) );
		do {
			$this->assertIsArray( $answer );
			foreach ( array_keys( $told ) as $key ) {
				$told[ $key ] = array_values( array_unique( array_merge( $told[ $key ], $answer[ $key ] ) ) );
			}
			$left   = $answer['left'];
			$answer = $left > 0 ? Abilities::dispatch( 'POST', '/cortext/v1/folder/work' ) : null;
		} while ( $left > 0 );
		$this->assertSame( 0, FolderWork::left() );
		return $told;
	}

	private function template( string $title ): \WP_Post {
		return get_posts(
			array(
				'post_type'   => Template::POST_TYPE,
				'post_status' => 'any',
				'title'       => $title,
			)
		)[0];
	}

	private static function large_block(): string {
		return '<!-- wp:image {"id":{id},"sizeSlug":"large","linkDestination":"none"} --><figure class="wp-block-image size-large"><img src="{large}" alt="Tram" class="wp-image-{id}"/></figure><!-- /wp:image -->';
	}

	private function assertWPError( $value ): void {
		$this->assertInstanceOf( \WP_Error::class, $value );
	}
}
