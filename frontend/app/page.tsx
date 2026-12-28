import { HeroSection } from "@/components/sections/HeroSection";
import { LiveDashboard } from "@/components/sections/LiveDashboard";
import {
    AutonomyBanner,
    MechanismGrid,
    TrustGrid,
    BuySection,
    Roadmap,
    FinalCTA,
} from "@/components/sections/StaticSections";

export default function Home() {
    return (
        <>
            <HeroSection />
            <LiveDashboard />
            <AutonomyBanner />
            <MechanismGrid />
            <TrustGrid />
            <BuySection />
            <Roadmap />
            <FinalCTA />
        </>
    );
}
