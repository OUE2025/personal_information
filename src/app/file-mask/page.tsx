import FileMaskPage from "@/components/file-mask-page";

type PageProps = {
  searchParams: Promise<{ standalone?: string | string[] }>;
};

export default async function Page({ searchParams }: PageProps) {
  const params = await searchParams;
  const standalone = params.standalone === "1";
  return <FileMaskPage standalone={standalone} />;
}
