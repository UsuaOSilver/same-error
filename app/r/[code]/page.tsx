import Board from "./board";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <Board code={decodeURIComponent((await params).code)} />;
}
