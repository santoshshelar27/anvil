# Homebrew formula template for Anvil (T32).
# Replace <VERSION> and <SHA256> after cutting a GitHub release tag (vX.Y.Z).
class Anvil < Formula
  desc "Local-first terminal AI coding agent with zero runtime dependencies"
  homepage "https://github.com/santoshshelar27/anvil"
  license "Apache-2.0"
  version "<VERSION>"

  on_macos do
    on_arm do
      url "https://github.com/santoshshelar27/anvil/releases/download/v<VERSION>/anvil-darwin-arm64"
      sha256 "<SHA256_DARWIN_ARM64>"
    end
    on_intel do
      url "https://github.com/santoshshelar27/anvil/releases/download/v<VERSION>/anvil-darwin-x64"
      sha256 "<SHA256_DARWIN_X64>"
    end
  end

  def install
    bin.install Dir["anvil-*"].first => "anvil"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/anvil --version")
  end
end
