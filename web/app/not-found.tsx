import { Button, PageHead } from "@/components/ui";

export default function NotFound() {
  return (
    <div className="shell pb-10">
      <PageHead kicker="404" title="Nothing at this depth.">
        <p>The page you asked for is not part of this site.</p>
      </PageHead>
      <Button href="/">Back to the overview</Button>
    </div>
  );
}
